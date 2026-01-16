
import React, { useState, useRef, useEffect } from 'react';
import { TranslationItem } from '../types';
import { decode, decodeAudioData } from '../utils/audio';

interface TranslationCardProps {
  item: TranslationItem;
  onUpdate?: (updates: Partial<TranslationItem>) => void;
}

const TranslationCard: React.FC<TranslationCardProps> = ({ item, onUpdate }) => {
  const [isPlayingTarget, setIsPlayingTarget] = useState(false);
  const [isPlayingSource, setIsPlayingSource] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isEditingEnglish, setIsEditingEnglish] = useState(false);
  const [isEditingChinese, setIsEditingChinese] = useState(false);
  const [localEnglish, setLocalEnglish] = useState(item.english);
  const [localChinese, setLocalChinese] = useState(item.chinese);

  const englishRef = useRef<HTMLTextAreaElement>(null);
  const chineseRef = useRef<HTMLTextAreaElement>(null);

  const isTeacher = item.sourceLanguage === 'en';
  const sourceLabel = isTeacher ? 'Teacher' : 'Listener';
  const targetLabel = isTeacher ? 'Translation' : 'English Translation';

  useEffect(() => {
    setLocalEnglish(item.english);
  }, [item.english]);

  useEffect(() => {
    setLocalChinese(item.chinese);
  }, [item.chinese]);

  const clearError = () => setError(null);

  const playTargetAudio = async () => {
    if (isPlayingTarget) return;
    clearError();
    
    const targetText = isTeacher ? item.chinese : item.english;
    const targetLang = isTeacher ? 'zh-CN' : 'en-US';

    if (item.audioData) {
      try {
        setIsPlayingTarget(true);
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        const bytes = decode(item.audioData);
        const buffer = await decodeAudioData(bytes, audioCtx, 24000, 1);
        
        const source = audioCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(audioCtx.destination);
        source.onended = () => setIsPlayingTarget(false);
        source.start();
      } catch (err) {
        playBrowserTts(targetText, targetLang, setIsPlayingTarget);
      }
    } else {
      playBrowserTts(targetText, targetLang, setIsPlayingTarget);
    }
  };

  const playBrowserTts = (text: string, lang: string, setPlaying: (p: boolean) => void) => {
    if (!('speechSynthesis' in window)) {
      setError('TTS not supported.');
      return;
    }
    clearError();
    setPlaying(true);
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = 0.95;
      utterance.onend = () => setPlaying(false);
      utterance.onerror = () => {
        setPlaying(false);
        setError('Playback failed.');
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      setPlaying(false);
      setError('Engine Error.');
    }
  };

  const handleSaveEnglish = () => {
    setIsEditingEnglish(false);
    if (localEnglish !== item.english) {
      onUpdate?.({ english: localEnglish });
    }
  };

  const handleSaveChinese = () => {
    setIsEditingChinese(false);
    if (localChinese !== item.chinese) {
      onUpdate?.({ chinese: localChinese });
    }
  };

  // Auto-resize textarea
  const adjustHeight = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    e.target.style.height = 'inherit';
    e.target.style.height = `${e.target.scrollHeight}px`;
  };

  return (
    <div className={`bg-white border-l-4 rounded-r-xl p-5 shadow-sm hover:shadow-md group/card transition-all mb-2 relative overflow-hidden ${isTeacher ? 'border-blue-500' : 'border-teal-500'}`}>
      {error && (
        <div className="absolute top-0 right-0 left-0 bg-red-50 px-4 py-1 flex items-center justify-between z-10">
          <span className="text-[9px] font-bold text-red-600 uppercase tracking-wider">{error}</span>
          <button onClick={clearError} className="text-red-400 font-black text-xs">×</button>
        </div>
      )}

      <div className={error ? "mt-4" : ""}>
        {/* Source Language Section */}
        <div className="flex items-start gap-4 mb-4">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-[10px] font-black px-2 py-0.5 rounded uppercase tracking-tighter ${isTeacher ? 'bg-slate-100 text-slate-500' : 'bg-teal-50 text-teal-600'}`}>
                {sourceLabel}
              </span>
              <span className="text-[10px] text-slate-300 font-bold uppercase tracking-widest">
                {item.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
            
            {isEditingEnglish ? (
              <textarea
                ref={englishRef}
                autoFocus
                className={`w-full bg-slate-50 border-0 focus:ring-2 focus:ring-slate-200 rounded-lg p-1 text-lg leading-relaxed font-medium resize-none overflow-hidden ${isTeacher ? 'text-slate-800' : 'text-teal-900'}`}
                value={localEnglish}
                onChange={(e) => { setLocalEnglish(e.target.value); adjustHeight(e); }}
                onBlur={handleSaveEnglish}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSaveEnglish(); } }}
                rows={1}
              />
            ) : (
              <p 
                onClick={() => setIsEditingEnglish(true)}
                className={`text-lg leading-relaxed font-medium cursor-text hover:bg-slate-50 rounded px-1 -mx-1 transition-colors ${isTeacher ? 'text-slate-800' : 'text-teal-900 font-noto-sans-sc'}`}
              >
                {item.english}
              </p>
            )}
          </div>
          <button 
            onClick={() => playBrowserTts(isTeacher ? item.english : item.chinese, isTeacher ? 'en-US' : 'zh-CN', setIsPlayingSource)}
            disabled={isPlayingSource}
            className={`mt-6 p-2 rounded-xl transition-all ${
              isPlayingSource 
              ? 'bg-slate-200 text-slate-600 animate-pulse' 
              : 'bg-slate-50 text-slate-300 hover:bg-slate-100 hover:text-slate-600 opacity-0 group-hover/card:opacity-100'
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
          </button>
        </div>

        <div className={`border-t mb-4 ${isTeacher ? 'border-slate-50' : 'border-teal-50/50'}`}></div>

        {/* Target Language Section */}
        <div className="flex items-start gap-4">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-[10px] font-black px-2 py-0.5 rounded uppercase tracking-tighter ${isTeacher ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-500'}`}>
                {targetLabel}
              </span>
            </div>
            
            {isEditingChinese ? (
              <textarea
                ref={chineseRef}
                autoFocus
                className={`w-full bg-slate-50 border-0 focus:ring-2 focus:ring-blue-100 rounded-lg p-1 text-2xl font-bold leading-tight resize-none overflow-hidden ${isTeacher ? 'text-blue-700' : 'text-slate-900'}`}
                value={localChinese}
                onChange={(e) => { setLocalChinese(e.target.value); adjustHeight(e); }}
                onBlur={handleSaveChinese}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSaveChinese(); } }}
                rows={1}
              />
            ) : (
              <p 
                onClick={() => setIsEditingChinese(true)}
                className={`text-2xl font-bold leading-tight cursor-text hover:bg-slate-50 rounded px-1 -mx-1 transition-colors ${isTeacher ? 'text-blue-700 font-noto-sans-sc' : 'text-slate-900'}`}
              >
                {item.chinese}
              </p>
            )}
          </div>
          <button 
            onClick={playTargetAudio}
            disabled={isPlayingTarget}
            className={`mt-1 p-3 rounded-2xl transition-all shadow-sm ${
              isPlayingTarget 
              ? 'bg-slate-800 text-white animate-pulse' 
              : isTeacher 
                ? 'bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-100' 
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
          </button>
        </div>
      </div>
    </div>
  );
};

export default TranslationCard;
