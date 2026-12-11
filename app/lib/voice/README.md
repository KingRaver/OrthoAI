# OrthoAI Voice System - Complete Documentation

Type: spec
Status: complete
Last verified: 2026-12-01 at `531386f`

## Overview

The voice system is a **hands-free conversational interface** that combines speech-to-text (STT) and text-to-speech (TTS) for voice interactions with the local LLM. It creates a conversation loop: listen → transcribe → think → speak → auto-resume.

### Key Features

- **Whisper STT**: A whisper.cpp server, or a persistent Python Whisper worker
- **Piper TTS**: A persistent Python Piper worker
- **Auto-resume conversation loop**: Continues listening after the AI responds
- **Adaptive silence detection**: Thresholds follow the background noise level
- **Barge-in**: Speaking over the reply interrupts it
- **Real-time audio visualization**: Live frequency and amplitude analysis
- **State management**: Conversation state machine in `useVoiceFlow`

---

## Architecture Overview

```
┌────────────────────────────────────────────────┐
│           User Speaks to Microphone            │
└────────────────┬───────────────────────────────┘
                 │
     ┌───────────▼───────────┐
     │   useVoiceInput       │
     │  (STT with Whisper)   │
     │                       │
     │  • Audio recording    │
     │  • Silence detection  │
     │  • Transcription      │
     └───────────┬───────────┘
                 │
     ┌───────────▼───────────┐
     │   useVoiceFlow        │
     │  (Orchestrator)       │
     │                       │
     │  • State machine      │
     │  • Auto-resume logic  │
     │  • Error handling     │
     └───────────┬───────────┘
                 │
     ┌───────────▼───────────┐
     │  Chat Component       │
     │  (LLM Integration)    │
     │                       │
     │  • Send to LLM        │
     │  • Receive response   │
     │  • Trigger TTS        │
     └───────────┬───────────┘
                 │
     ┌───────────▼───────────┐
     │   useVoiceOutput      │
     │  (TTS with Piper)     │
     │                       │
     │  • Generate speech    │
     │  • Play audio         │
     │  • Frequency analysis │
     └───────────┬───────────┘
                 │
     ┌───────────▼───────────┐
     │   Audio plays from    │
     │      Speakers         │
     └───────────────────────┘
```

---

## Directory Structure

```
app/lib/voice/
├── README.md                     # This file - comprehensive documentation
├── useVoiceFlow.ts              # Main orchestrator hook - conversation flow
├── useVoiceInput.ts             # STT - recording and speech detection
├── useVoiceOutput.ts            # TTS - playback
├── voiceStateManager.ts         # State management singleton
├── audioRecorder.ts             # PCM recording and WAV encoding
├── audioAnalyzer.ts             # Real-time frequency and beat analysis
└── server/
    ├── sttService.ts            # whisper.cpp server and Whisper worker
    ├── piperService.ts          # Piper worker
    └── jsonLineWorker.ts        # Python worker process client

scripts/voice/
├── whisper_worker.py
└── piper_worker.py
```

---

## How It Works - Step by Step

### Complete Conversation Flow

```
1. User clicks microphone button
   ├─► useVoiceFlow.startListening() called
   └─► State: idle → listening

2. useVoiceInput starts recording
   ├─► Microphone access requested
   ├─► AudioContext and AudioWorklet initialized
   └─► Raw audio chunks and levels monitored

3. Speech detection waits for speech
   ├─► Estimates the background noise level
   ├─► Waits for several chunks above the speech threshold
   └─► User starts speaking: "What are the rehab phases after ACL reconstruction?"

4. Continuous monitoring during speech
   ├─► Any chunk above the silence threshold resets the silence timer
   ├─► Natural pauses don't stop recording
   └─► User finishes speaking

5. Silence detected after speech ends
   ├─► 3 seconds at or below the silence threshold
   ├─► Recording stops automatically (or at 45 seconds)
   └─► State: listening → processing

6. Audio transcription
   ├─► Audio encoded as WAV in the browser
   ├─► Sent to /api/stt
   ├─► Transcript received
   └─► State: processing → thinking

7. LLM processes the query
   ├─► Chat component sends to LLM
   ├─► Model generates response
   └─► Response received

8. Text-to-speech generation
   ├─► Response sent to /api/piper-tts
   ├─► Piper worker generates audio (WAV format)
   ├─► Audio blob received
   └─► State: thinking → speaking

9. Audio playback with visualization
   ├─► Audio element plays response
   ├─► Real-time frequency analysis
   ├─► UI shows amplitude/beat visualization
   └─► Playback completes

10. Auto-resume conversation loop
    ├─► 500ms delay for natural flow
    ├─► useVoiceInput.resumeListening() called
    ├─► Returns to step 2 (recording resumes)
    └─► State: speaking → auto-resuming → listening

11. Seamless loop continues until user stops
    └─► User clicks microphone OFF
```

---

## Component Breakdown

### 1. useVoiceFlow (Main Orchestrator)

**Purpose**: High-level conversation flow management

**Responsibilities**:
- Coordinate STT and TTS hooks
- Manage conversation state machine
- Handle auto-resume logic
- Provide unified API for Chat component

**Key States**:
```typescript
type ConversationState =
  | 'idle'          // Ready, waiting to start
  | 'listening'     // Recording user speech
  | 'processing'    // Converting speech to text
  | 'thinking'      // LLM is generating response
  | 'speaking'      // Playing AI response
  | 'auto-resuming' // Brief delay before resuming listening
  | 'error';        // Error occurred
```

**Usage Example**:
```typescript
const voiceFlow = useVoiceFlow({
  onTranscript: (text) => {
    // Send transcript to LLM
    sendMessage(text);
  },
  onError: (error) => {
    console.error('Voice error:', error);
  },
  onStateChange: (state) => {
    console.log('State changed:', state);
  }
});

// Start conversation
<Button onClick={voiceFlow.startListening}>
  Start Voice Chat
</Button>

// When LLM responds
useEffect(() => {
  if (llmResponse) {
    voiceFlow.speakResponse(llmResponse);
  }
}, [llmResponse]);
```

**Key Methods**:
- `startListening()` - Begin voice conversation
- `stopListening()` - Stop voice conversation
- `speakResponse(text)` - Speak AI response and auto-resume
- `setThinking()` - Notify LLM is processing
- `autoResumeListening()` - Resume after speaking

While a reply plays, speech held for about 220 ms interrupts it and starts listening again.

---

### 2. useVoiceInput (Speech-to-Text)

**Purpose**: Capture user speech and send it for transcription

**Features**:
- Real-time audio level monitoring
- Adaptive speech and silence detection
- PCM recording encoded as WAV
- `/api/stt` integration

**Speech Detection**:

Thresholds are derived from the estimated noise floor and the microphone sensitivity (`deriveThresholds` in `useVoiceInput.ts`). Levels are RMS values.

```typescript
silenceThreshold = clamp((noiseFloor * 1.8 + 0.002) / sensitivity, 0.002, 0.03)
speechThreshold  = clamp(silenceThreshold * 2.4, silenceThreshold + 0.003, 0.08)

// sensitivity: 0.5 - 2.0, default 1
// noiseFloor: starts at 0.004 and adapts during recording
silenceThresholdMs = 3000       // Silence needed to stop
```

1. Recording waits for speech before counting silence
2. Speech starts after about four chunks above the speech threshold
3. Any chunk above the silence threshold resets the silence timer
4. Recording stops after 3 seconds of silence, or at the maximum length
5. If no speech was detected by the maximum length, nothing is transcribed

**Configuration Options**:
```typescript
useVoiceInput({
  onTranscript: (text) => {},
  onStateChange: (state) => {},
  onError: (error) => {},
  silenceThresholdMs: 3000,       // Adjust silence duration
  microphoneSensitivity: 1        // 0.5 - 2.0
})
```

**Audio Settings**:
```typescript
// Microphone constraints (optimized for speech)
audio: {
  echoCancellation: true,      // Remove echo
  noiseSuppression: true,      // Filter background noise
  autoGainControl: true,       // Boost quiet microphones
  sampleRate: 48000,           // High quality
  channelCount: 1              // Mono
}
```

---

### 3. useVoiceOutput (Text-to-Speech)

**Purpose**: Convert text to speech using Piper TTS and play audio

**Features**:
- Fast Piper TTS integration
- Real-time frequency analysis
- Beat detection for visualization
- Progress tracking
- Error recovery

**Workflow**:
```typescript
1. speak(text) called
   ├─► Abort any previous TTS request
   ├─► Set state: isGenerating = true
   └─► Call /api/piper-tts

2. Piper TTS generates audio
   ├─► Server sends the text to the Piper worker
   ├─► Returns WAV audio
   └─► Client receives blob

3. Audio playback preparation
   ├─► Create blob URL
   ├─► Resume AudioContext (if suspended)
   ├─► Set audio element source
   └─► Start playback

4. Real-time analysis
   ├─► Frequency analyzer active
   ├─► Extract amplitude and beat
   ├─► Update progress (0-1)
   └─► Fire onFrequencyAnalysis callback

5. Playback completion
   ├─► Audio ends naturally
   ├─► Fire onPlaybackEnd callback
   ├─► Clean up blob URL
   └─► Set state: isPlaying = false
```

**Usage Example**:
```typescript
const voiceOutput = useVoiceOutput({
  onFrequencyAnalysis: (data) => {
    // Update visualization
    updateVisualization(data.amplitude, data.beat);
  },
  onPlaybackEnd: () => {
    // Resume listening or other action
  },
  voice: 'en_US-libritts-high'  // Piper voice model
});

// Speak response
await voiceOutput.speak("Here are the rehab phases...");
```

**Piper Voices**: any `.onnx` file in the voice folder. The default is `en_US-libritts-high`. `GET /api/piper-tts` lists the installed voices.

---

### 4. voiceStateManager (Centralized State)

**Purpose**: Singleton state manager for voice context

**Use Case**: Share voice state across multiple components

```typescript
import { getVoiceStateManager } from './voiceStateManager';

const stateManager = getVoiceStateManager();

// Subscribe to state changes
const unsubscribe = stateManager.subscribe((state) => {
  console.log('Voice state:', state);
});

// Update state
stateManager.setState('listening');
stateManager.setUserTranscript('Hello');
stateManager.setAudioAmplitude(0.7);

// Cleanup
unsubscribe();
```

---

### 5. audioRecorder (Recording and WAV Encoding)

**Purpose**: Record raw audio and encode it as WAV

- `AudioContextRecorder` - Captures PCM chunks through an AudioWorklet and returns a WAV blob
- `AudioProcessor` - Level, resampling and trimming helpers
- `WAVEncoder` - 16-bit PCM WAV encoding
- `webmToWav` - WebM conversion helper, not used by the hooks

```typescript
import { AudioContextRecorder } from './audioRecorder';

const recorder = new AudioContextRecorder();
await recorder.init(stream);
recorder.start();
// ... later
const wavBlob = recorder.stop();
```

The Whisper worker resamples the audio to 16 kHz.

---

### 6. audioAnalyzer (Real-time Frequency Analysis)

**Purpose**: Extract frequency, amplitude, and beat data for visualization

```typescript
import { AudioAnalyzer, extractBeatFromFrequency } from './audioAnalyzer';

const analyzer = new AudioAnalyzer((data) => {
  console.log('Frequency:', data.frequency);
  console.log('Amplitude:', data.amplitude);

  const beat = extractBeatFromFrequency(
    data.frequency,
    data.amplitude,
    previousAmplitude
  );
}, audioContext);

analyzer.start();
// ... later
analyzer.stop();
analyzer.dispose();
```

---

## Integration Guide

### Step 1: Install Dependencies

```bash
npm install
```

Install Whisper and Piper (see environment setup below).

### Step 2: Add Voice Toggle to UI

```typescript
'use client';

import { useVoiceFlow } from '@/app/lib/voice/useVoiceFlow';

export default function ChatWithVoice() {
  const [messages, setMessages] = useState([]);
  const [isVoiceEnabled, setIsVoiceEnabled] = useState(false);

  const voiceFlow = useVoiceFlow({
    onTranscript: async (text) => {
      // Send user transcript to LLM
      const response = await sendToLLM(text);

      // Speak the response
      if (isVoiceEnabled) {
        await voiceFlow.speakResponse(response);
      }
    },
    onError: (error) => {
      console.error('Voice error:', error);
    }
  });

  const toggleVoice = () => {
    if (isVoiceEnabled) {
      voiceFlow.stopListening();
    } else {
      voiceFlow.startListening();
    }
    setIsVoiceEnabled(!isVoiceEnabled);
  };

  return (
    <div>
      <Button onClick={toggleVoice}>
        {isVoiceEnabled ? 'Stop Voice' : 'Start Voice'}
      </Button>

      <StateIndicator state={voiceFlow.state} />
      <AudioLevelMeter level={voiceFlow.audioLevel} />
    </div>
  );
}
```

### Step 3: Speech-to-Text Service

[`app/api/stt/route.ts`](../../api/stt/route.ts) accepts WAV audio, as the request body or as the `audio` form field, up to 15 MiB. [`server/sttService.ts`](server/sttService.ts) transcribes it:

1. With `STT_BACKEND_PREFERENCE=auto` (default), it tries the whisper.cpp server at `WHISPER_SERVER_URL`. If that fails, it uses the Python worker and skips the server for `STT_SERVER_COOLDOWN_MS`.
2. `worker` uses only the Python worker. `whispercpp` requires the server.

The server is started automatically only when `WHISPER_SERVER_AUTO_START=true` or `WHISPER_SERVER_COMMAND` is set.

### Step 4: Text-to-Speech Service

[`app/api/piper-tts/route.ts`](../../api/piper-tts/route.ts) takes `{ text, voice }` and returns WAV audio. [`server/piperService.ts`](server/piperService.ts) keeps one Python worker with the voice loaded, and restarts it when the voice changes. Text is limited to 5000 characters.

---

## Environment Setup

Install the Python packages for the interpreter the app uses (`python3` by default). Both at their tested versions:

```bash
python3 -m pip install -r scripts/voice/requirements.txt
```

Or one at a time:

### Install Whisper (STT)

```bash
pip install openai-whisper
```

The worker loads the `WHISPER_MODEL` model (default `small`) when it starts. Whisper downloads it on first use.

Optional: run a whisper.cpp server on `http://127.0.0.1:8178` to use it in place of the worker.

### Install Piper (TTS)

```bash
pip install piper-tts

# Download the default voice into the default folder
python3 -m piper.download_voices en_US-libritts-high --data-dir ~/.piper/models
```

### Environment Variables

All are optional. Defaults:

```env
# .env.local
STT_BACKEND_PREFERENCE=auto
WHISPER_MODEL=small
WHISPER_DEVICE=cpu
WHISPER_PYTHON_CMD=python3
PIPER_PYTHON_CMD=python3
PIPER_MODELS_DIR=/absolute/path/to/voices   # Default: ~/.piper/models
NEXT_PUBLIC_VOICE_MAX_RECORDING_MS=45000
```

All voice variables are listed in [`guides/CONFIGURATION.md`](../../../guides/CONFIGURATION.md#voice).

---

## Configuration & Tuning

### Silence Detection Thresholds

There are no fixed thresholds to edit. Use the **Mic Sensitivity** slider in the toolbar (0.5x - 2.0x):

| Situation | Setting |
|-----------|---------|
| Noisy room picks up background sound | Lower the sensitivity |
| Quiet speech or microphone is missed | Raise the sensitivity |

The silence duration (`silenceThresholdMs`, 3000 ms) is set in [`useVoiceFlow.ts`](useVoiceFlow.ts).

### Audio Quality Settings

Located in [`useVoiceInput.ts`](useVoiceInput.ts):

```typescript
audio: {
  echoCancellation: true,       // Disable in studio environments
  noiseSuppression: true,       // Disable for music/effects
  autoGainControl: true,        // Disable if mic is already loud
  sampleRate: 48000,            // 44100 for lower bandwidth
  channelCount: 1               // Always use 1 (mono)
}
```

### TTS Voice and Speed

The chat uses the hook's default voice, `en_US-libritts-high`. Pass `voice` to `useVoiceOutput` to use another installed voice. `PIPER_LENGTH_SCALE` (default `0.85`) sets speed, and `PIPER_VOLUME` sets volume.

---

## Performance Characteristics

### Latency Breakdown (M4 MacBook Air 16GB)

| Stage | Time | Notes |
|-------|------|-------|
| User speaks | Variable | User-dependent |
| Silence detection | 3000ms | Configurable (silenceThresholdMs) |
| WAV encoding | 100-200ms | Client-side processing |
| Whisper transcription | 500-2000ms | Depends on speech length |
| LLM thinking | Variable | Model-dependent (2-10s typical) |
| Piper TTS generation | 1000-3000ms | Voice model dependent |
| Audio playback | Variable | Response length |
| **Total roundtrip** | **~7-20s** | From speech end to response start |

### Optimization Tips

**Reduce latency**:
1. **Shorten the silence duration** (`silenceThresholdMs`) to 2-2.5 seconds
2. **Use a faster Piper voice** (a medium or low quality voice)
3. **Use a smaller Whisper model** (`WHISPER_MODEL=base.en` or `tiny.en`)

**Improve accuracy**:
1. **Lengthen the silence duration** to 4-5 seconds (capture full thoughts)
2. **Use a larger Whisper model** (`WHISPER_MODEL=medium.en`)
3. **Adjust Mic Sensitivity** for your microphone

---

## Troubleshooting

### "Microphone permission denied"

**Cause**: Browser hasn't granted mic access

**Fix**:
1. Check browser settings (chrome://settings/content/microphone)
2. Ensure you're on HTTPS (or localhost)
3. Click "Allow" when prompted

### "Speech cuts off mid-sentence"

**Cause**: Quiet speech falls below the silence threshold, or pauses are longer than 3 seconds

**Fix**: Raise Mic Sensitivity, or lengthen `silenceThresholdMs` in `useVoiceFlow.ts`

### "Recording doesn't start when I speak"

**Cause**: Speech does not reach the speech threshold

**Fix**: Raise Mic Sensitivity, or increase microphone volume in system settings

### "Whisper transcription fails"

**Check**:
1. Whisper imports: `python3 -c "import whisper"`
2. The server log, with `DEBUG_VOICE_SERVER=true`
3. `/api/health` reports the voice services

**Common errors**:
- "Failed to load Whisper model" - Check `WHISPER_MODEL`
- "Worker startup timed out" - A first model download can exceed `WHISPER_WORKER_STARTUP_TIMEOUT_MS`
- "whisper.cpp server required but unavailable" - Start the server, or use `STT_BACKEND_PREFERENCE=auto`

### "Piper TTS fails or sounds distorted"

**Check**:
1. Piper imports: `python3 -c "import piper"`
2. The voice exists: `ls ~/.piper/models` (or `PIPER_MODELS_DIR`)
3. List what the app sees: `curl http://127.0.0.1:3000/api/piper-tts`

**Common errors**:
- "Voice model not found" - Download the voice (see Environment Setup)
- "Text too long" - The limit is `PIPER_TEXT_LIMIT`

### "Auto-resume doesn't work"

**Cause**: Voice disabled before TTS finishes

**Fix**: Ensure voice toggle stays ON during entire conversation

**Debug**: Check console logs for:
```
[VoiceFlow] State: auto-resuming
[VoiceInput] Speech detected (threshold=..., level=...)
```

### "AudioContext suspended" error

**Cause**: Browser autoplay restriction

**Fix**: Already handled automatically in code ([useVoiceOutput.ts](useVoiceOutput.ts))

If still occurring, user must interact with page first (click button).

---

## API Quick Reference

### useVoiceFlow

```typescript
const voiceFlow = useVoiceFlow({
  onTranscript: (text: string) => void,
  onError?: (error: string) => void,
  onStateChange?: (state: ConversationState) => void,
  microphoneSensitivity?: number
});

// State
voiceFlow.state                    // Current conversation state
voiceFlow.userTranscript           // Last user transcript
voiceFlow.transcriptionConfidence  // 0-1, or null
voiceFlow.audioLevel               // Microphone level
voiceFlow.speakingProgress         // 0-1 playback progress
voiceFlow.aiResponse               // Last AI response
voiceFlow.error                    // Error message (if any)
voiceFlow.audioFrequency           // { beat, amplitude }
voiceFlow.isListening              // Is currently recording
voiceFlow.isProcessing             // Is transcribing
voiceFlow.isPlaying                // Is playing TTS
voiceFlow.voiceEnabled             // Is voice mode active

// Methods
voiceFlow.startListening()         // Begin voice conversation
voiceFlow.stopListening()          // Stop voice conversation
voiceFlow.speakResponse(text)      // Speak AI response
voiceFlow.setThinking()            // Notify LLM is processing
voiceFlow.autoResumeListening()    // Resume after speaking
voiceFlow.clearError()             // Clear error state
```

### useVoiceInput

```typescript
const voiceInput = useVoiceInput({
  onTranscript?: (text: string) => void,
  onStateChange?: (state: VoiceState) => void,
  onError?: (error: string) => void,
  silenceThresholdMs?: number,
  microphoneSensitivity?: number
});

// State
voiceInput.state                   // 'idle' | 'listening' | 'processing' | 'error'
voiceInput.isEnabled               // Is microphone active
voiceInput.isRecording             // Is currently recording
voiceInput.transcript              // Current transcript
voiceInput.transcriptionConfidence // 0-1, or null
voiceInput.audioLevel              // 0-1 audio level
voiceInput.error                   // Error message

// Methods
voiceInput.startListening()        // Start recording
voiceInput.stopListening()         // Stop recording
voiceInput.resumeListening()       // Resume after pause
voiceInput.clearTranscript()       // Clear transcript
voiceInput.startInterruptDetection(onInterrupt)  // Listen for barge-in
voiceInput.stopInterruptDetection()
```

### useVoiceOutput

```typescript
const voiceOutput = useVoiceOutput({
  onFrequencyAnalysis?: (data: FrequencyData) => void,
  onPlaybackEnd?: () => void,
  onError?: (error: string) => void,
  voice?: string
});

// State
voiceOutput.isPlaying              // Is audio playing
voiceOutput.isGenerating           // Is generating TTS
voiceOutput.progress               // 0-1 playback progress
voiceOutput.error                  // Error message

// Methods
await voiceOutput.speak(text)      // Generate and play TTS
voiceOutput.stop()                 // Stop playback
voiceOutput.getAudioLevel()        // Get current audio level (0-1)
```

---

## Testing

### Manual Testing Checklist

- [ ] Click microphone → Recording starts
- [ ] Speak with natural pauses → Doesn't cut off
- [ ] Stop speaking for 3 seconds → Auto-stops
- [ ] Transcript appears → Correct text
- [ ] LLM responds → TTS plays
- [ ] TTS finishes → Auto-resumes listening
- [ ] Speak again → Seamless loop continues
- [ ] Click microphone OFF → Everything stops
- [ ] Check console logs → No errors

### Console Debug Logs

Set `NEXT_PUBLIC_DEBUG_VOICE=true` and check the browser console:

```
[VoiceFlow] State: listening
[VoiceInput] Speech detected (threshold=0.0221, level=0.0245)
[VoiceFlow] Transcript received: "..."
[VoiceFlow] State: processing
[VoiceFlow] State: thinking
[VoiceFlow] State: speaking
[VoiceOutput] Starting TTS for text (234 chars): "..."
[VoiceOutput] Audio playback started successfully
[VoiceFlow] State: auto-resuming
```

For server logs, set `DEBUG_VOICE_SERVER=true`.

### Common Test Scenarios

1. **Background noise**: Verify doesn't trigger false positives
2. **Quiet speech**: Verify captures low-volume speech
3. **Long sentences**: Verify doesn't cut off prematurely
4. **Short commands**: Verify stops after brief speech
5. **Rapid conversation**: Verify auto-resume works seamlessly

---

## Related Documentation

- [SPEECH_DETECTION_FIX.md](../../../incidents/SPEECH_DETECTION_FIX.md) - An earlier silence detection fix
- [VOICE_OPTIMIZATION.md](../../../incidents/VOICE_OPTIMIZATION.md) - Earlier performance notes
- [Memory System README](../memory/README.md) - Memory integration with voice

---

## Future Enhancements

### Planned Features

- [ ] **Voice activity detection (VAD)**: More sophisticated speech detection using ML models
- [ ] **Streaming STT**: Real-time transcription as user speaks (Whisper streaming)
- [ ] **Streaming TTS**: Start playing audio before full generation completes
- [ ] **Voice cloning**: Clone user's voice for more natural conversations
- [ ] **Multi-language support**: Auto-detect language and use appropriate models
- [x] **Background noise adaptation**: Thresholds follow the noise floor within a recording
- [x] **Conversation interruption**: Barge-in interrupts the reply
- [ ] **Voice commands**: Special commands like "stop", "repeat", "slower"

### Experimental Ideas

- Wake word detection ("Hey OrthoAI")
- Emotion detection from voice tone
- Speaker diarization (multi-user conversations)
- Real-time translation between languages

---

## License

©2026 | Vivid Visions | HackerReign™
