
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { TranslationItem, LiveStatus } from './types';
import { createPcmBlob, decode, decodeAudioData } from './utils/audio';
import TranslationCard from './components/TranslationCard';

const SYSTEM_INSTRUCTION = `You are an expert bidirectional English-Chinese educational translator for live meetings.
1. Detection: Automatically detect if the speaker is speaking English or Chinese.
2. Translation (Teacher - EN to ZH): If the speaker is using English, translate it to Simplified Chinese. For technical terms (e.g., "photosynthesis"), include Pinyin in parentheses: "光合作用 (guāng hé zuò yòng)".
3. Translation (Listener - ZH to EN): If the speaker is using Chinese, translate it to clear, natural English.
4. Tone: Encouraging, professional, and clear.
5. Constraint: ONLY output the translated text. Do not add commentary or filler.
6. Transcription: Both directions will be transcribed and translated in real-time.`;

const AVAILABLE_VOICES = [
  { id: 'Kore', name: 'Kore (Balanced)' },
  { id: 'Puck', name: 'Puck (Deep)' },
  { id: 'Charon', name: 'Charon (Natural)' },
  { id: 'Fenrir', name: 'Fenrir (Vibrant)' },
  { id: 'Zephyr', name: 'Zephyr (Soft)' },
];

const App: React.FC = () => {
  const [history, setHistory] = useState<TranslationItem[]>([]);
  const [status, setStatus] = useState<LiveStatus>({
    isActive: false,
    isConnecting: false,
    error: null,
  });
  
  const [currentInput, setCurrentInput] = useState('');
  const [currentOutput, setCurrentOutput] = useState('');
  const [isLoudspeakerOn, setIsLoudspeakerOn] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState('Kore');

  const audioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentTurnAudioBuffer = useRef<string[]>([]);

  const containsChinese = (text: string) => /[\u4e00-\u9fa5]/.test(text);

  // Reliable scrolling effect for live transcription and history updates
  useEffect(() => {
    if (scrollRef.current) {
      const el = scrollRef.current;
      el.scrollTop = el.scrollHeight;
    }
  }, [history, currentInput, currentOutput]);

  const updateHistoryItem = useCallback((id: string, updates: Partial<TranslationItem>) => {
    setHistory(prev => prev.map(item => item.id === id ? { ...item, ...updates } : item));
  }, []);

  const stopLive = useCallback(() => {
    if (sessionRef.current) {
      try { sessionRef.current.close?.(); } catch (e) {}
      sessionRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(console.error);
      audioContextRef.current = null;
    }
    if (activeSourcesRef.current) {
      activeSourcesRef.current.forEach(s => {
        try { s.stop(); } catch(e) {}
      });
      activeSourcesRef.current.clear();
    }
    setStatus({ isActive: false, isConnecting: false, error: null });
    setCurrentInput('');
    setCurrentOutput('');
    nextStartTimeRef.current = 0;
  }, []);

  const startLive = async () => {
    // Check if key selection is needed (standard practice for high-tier models in this environment)
    if ((window as any).aistudio && !(await (window as any).aistudio.hasSelectedApiKey())) {
      await (window as any).aistudio.openSelectKey();
    }

    if (!process.env.API_KEY) {
      setStatus(prev => ({ ...prev, error: 'API Key is missing.' }));
      return;
    }

    setStatus({ isActive: false, isConnecting: true, error: null });

    try {
      // Create new instance to ensure up-to-date key
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      audioContextRef.current = outputCtx;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: SYSTEM_INSTRUCTION,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            const source = inputCtx.createMediaStreamSource(stream);
            const scriptProcessor = inputCtx.createScriptProcessor(4096, 1, 1);
            
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createPcmBlob(inputData);
              // CRITICAL: use sessionPromise to avoid stale session variable closures
              sessionPromise.then(session => {
                try {
                  session.sendRealtimeInput({ media: pcmBlob });
                } catch (err) {
                  console.error('Failed to send input:', err);
                }
              }).catch(e => console.error('Session promise rejected during input:', e));
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputCtx.destination);
            setStatus({ isActive: true, isConnecting: false, error: null });
          },
          onmessage: async (message: LiveServerMessage) => {
            if (message.serverContent?.inputTranscription) {
              setCurrentInput(prev => prev + message.serverContent!.inputTranscription!.text);
            }
            if (message.serverContent?.outputTranscription) {
              setCurrentOutput(prev => prev + message.serverContent!.outputTranscription!.text);
            }

            const parts = message.serverContent?.modelTurn?.parts;
            if (parts && parts.length > 0) {
              for (const part of parts) {
                if (part.inlineData?.data) {
                  const audioData = part.inlineData.data;
                  currentTurnAudioBuffer.current.push(audioData);
                  
                  if (isLoudspeakerOn) {
                    nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);
                    const bytes = decode(audioData);
                    const buffer = await decodeAudioData(bytes, outputCtx, 24000, 1);
                    
                    const source = outputCtx.createBufferSource();
                    source.buffer = buffer;
                    source.connect(outputCtx.destination);
                    source.onended = () => activeSourcesRef.current.delete(source);
                    source.start(nextStartTimeRef.current);
                    nextStartTimeRef.current += buffer.duration;
                    activeSourcesRef.current.add(source);
                  }
                }
              }
            }

            if (message.serverContent?.turnComplete) {
              setHistory(prev => {
                const textA = currentInput.trim();
                const textB = currentOutput.trim();
                if (textA || textB) {
                  const isListenerTurn = containsChinese(textA);
                  return [...prev, {
                    id: Math.random().toString(36).substr(2, 9),
                    english: isListenerTurn ? textB : textA,
                    chinese: isListenerTurn ? textA : textB,
                    timestamp: new Date(),
                    audioData: currentTurnAudioBuffer.current.join(''),
                    sourceLanguage: isListenerTurn ? 'zh' : 'en',
                  }];
                }
                return prev;
              });
              setCurrentInput('');
              setCurrentOutput('');
              currentTurnAudioBuffer.current = [];
            }

            if (message.serverContent?.interrupted) {
              activeSourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              activeSourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }
          },
          onerror: (e: any) => {
            console.error('Session error event:', e);
            const errorMessage = e?.message || e?.toString() || 'Connection failed.';
            
            if (errorMessage.includes('Requested entity was not found')) {
              (window as any).aistudio?.openSelectKey();
              setStatus({ isActive: false, isConnecting: false, error: 'Model access requires a paid API key. Please select one.' });
            } else {
              setStatus(prev => ({ ...prev, error: `Session error: ${errorMessage}` }));
            }
            stopLive();
          },
          onclose: (e: CloseEvent) => {
            console.log('Session closed:', e);
            stopLive();
          },
        },
      });

      sessionRef.current = await sessionPromise;
    } catch (err: any) {
      console.error('Start failed with error:', err);
      const msg = err?.message || err?.toString() || 'Unknown error';
      
      if (msg.includes('Requested entity was not found')) {
        await (window as any).aistudio?.openSelectKey();
        setStatus({ isActive: false, isConnecting: false, error: 'Please select a valid API key for this model.' });
      } else {
        setStatus({ isActive: false, isConnecting: false, error: `Connection failed: ${msg}` });
      }
      stopLive();
    }
  };

  const isListenerSpeaking = containsChinese(currentInput);

  return (
    <div className="min-h-screen flex flex-col max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div className="flex items-center gap-3">
          <div className="bg-slate-900 text-white p-3 rounded-2xl shadow-slate-200 shadow-lg">
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight leading-none">EduMeeting Translator</h1>
            <p className="text-slate-400 text-sm mt-1 font-bold uppercase tracking-widest">Bidirectional Live Session</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 md:gap-4">
          <div className="relative inline-block">
            <select
              value={selectedVoice}
              onChange={(e) => setSelectedVoice(e.target.value)}
              disabled={status.isActive || status.isConnecting}
              className={`appearance-none bg-white border-2 border-slate-100 px-4 py-2.5 pr-10 rounded-2xl text-xs font-black uppercase tracking-wider transition-all focus:outline-none focus:border-blue-200 disabled:bg-slate-50 disabled:text-slate-400 cursor-pointer shadow-sm`}
            >
              {AVAILABLE_VOICES.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </div>
          </div>

          <button
            onClick={() => setIsLoudspeakerOn(!isLoudspeakerOn)}
            className={`p-3 rounded-2xl transition-all border-2 flex items-center gap-2 ${
              isLoudspeakerOn 
              ? 'bg-blue-50 text-blue-600 border-blue-100 shadow-sm' 
              : 'bg-slate-50 text-slate-400 border-slate-100'
            }`}
          >
            {isLoudspeakerOn ? (
              <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>
            )}
            <span className="text-[10px] font-black uppercase tracking-wider hidden sm:inline">{isLoudspeakerOn ? 'Speaker On' : 'Muted'}</span>
          </button>

          {status.isActive ? (
            <button
              onClick={stopLive}
              className="group flex items-center gap-3 bg-white text-red-600 hover:bg-red-50 border-2 border-red-100 px-6 py-3 rounded-2xl font-black transition-all shadow-sm active:scale-95"
            >
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600"></span>
              </span>
              End Meeting
            </button>
          ) : (
            <button
              onClick={startLive}
              disabled={status.isConnecting}
              className="flex items-center gap-3 bg-slate-900 text-white hover:bg-black disabled:bg-slate-300 px-8 py-3 rounded-2xl font-black transition-all shadow-xl shadow-slate-200 active:scale-95 transform hover:-translate-y-0.5"
            >
              {status.isConnecting ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                  Connecting...
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>
                  Start Tracking
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Stream Area */}
      <main className="flex-1 flex flex-col min-h-0 bg-white rounded-3xl border border-slate-100 shadow-2xl shadow-slate-200/50 overflow-hidden relative">
        {status.error && (
          <div className="absolute top-6 left-6 right-6 z-50 bg-red-600 text-white px-6 py-4 rounded-2xl flex justify-between items-center shadow-2xl animate-bounce">
            <span className="font-bold">{status.error}</span>
            <button onClick={() => setStatus(s => ({ ...s, error: null }))} className="bg-white/20 hover:bg-white/30 p-2 rounded-full transition-colors">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        )}

        <div 
          ref={scrollRef}
          className="flex-1 overflow-y-auto p-6 bg-slate-50/20 scroll-smooth flex flex-col gap-6"
        >
          {history.length === 0 && !currentInput && !currentOutput ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-12">
              <div className="w-20 h-20 bg-slate-100 rounded-3xl flex items-center justify-center mb-6">
                <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-slate-300"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
              </div>
              <h2 className="text-xl font-black text-slate-800 tracking-tight">Meeting History</h2>
              <p className="text-slate-400 mt-2 max-w-xs font-medium italic text-sm">Recording bidirectional translations in real-time.</p>
            </div>
          ) : (
            <>
              {history.map((item) => (
                <TranslationCard 
                  key={item.id} 
                  item={item} 
                  onUpdate={(updates) => updateHistoryItem(item.id, updates)}
                />
              ))}
              
              {/* Refined Live Panel */}
              {(currentInput || currentOutput || status.isActive) && (
                <div className={`rounded-[32px] p-8 shadow-sm border-l-[6px] transition-all duration-300 ${isListenerSpeaking ? 'bg-teal-50 border-teal-500' : 'bg-blue-50/50 border-blue-500'} min-h-[140px] flex flex-col justify-center`}>
                   <div className="flex items-center gap-3 mb-6">
                    <span className={`text-[11px] font-black uppercase tracking-[0.25em] text-slate-300`}>
                      {isListenerSpeaking ? 'TRACKING LISTENER...' : 'TRACKING TEACHER...'}
                    </span>
                  </div>
                  
                  <div className="space-y-4">
                    <p className={`text-xl font-medium leading-relaxed italic opacity-50 transition-opacity duration-300 ${isListenerSpeaking ? 'text-teal-900' : 'text-slate-600'}`}>
                      {currentInput || '...'}
                    </p>
                    <p className={`text-3xl font-black leading-tight transition-all duration-300 ${isListenerSpeaking ? 'text-teal-700 font-noto-sans-sc' : 'text-blue-700 font-noto-sans-sc'}`}>
                      {currentOutput || (status.isActive && !currentInput ? '' : '...')}
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      <footer className="mt-8 flex items-center justify-between px-2">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-green-500 shadow-green-200 shadow-lg"></span>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Active Engine</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-blue-500 shadow-blue-200 shadow-lg"></span>
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Live Auto-Scroll</span>
          </div>
        </div>
        <p className="text-[10px] font-black text-slate-300 uppercase tracking-widest">EduMeeting v2.7</p>
      </footer>
    </div>
  );
};

export default App;
