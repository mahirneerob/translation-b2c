
export interface TranslationItem {
  id: string;
  english: string;
  chinese: string;
  timestamp: Date;
  audioData?: string; // Base64 audio data for replay
  sourceLanguage: 'en' | 'zh';
}

export interface LiveStatus {
  isActive: boolean;
  isConnecting: boolean;
  error: string | null;
}
