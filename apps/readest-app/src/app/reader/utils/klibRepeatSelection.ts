/**
 * KLib Reader: "Speak on Repeat" for selected text. The selection is read
 * aloud, then again after a short pause, until read-aloud is stopped. It is
 * the one-time selection reading (useTTSControl) looped; A-B repeat in the
 * player stays the way to repeat whole sentences while reading the book.
 */

/** The pause between two readings of the selection. */
export const KLIB_REPEAT_GAP_MS = 1000;
const PAUSED_POLL_MS = 250;

/** What the loop needs of TTSController. */
export interface KLibRepeatSpeaker {
  readonly state: string;
  speak(
    ssml: string | Promise<string>,
    oneTime: boolean,
    onSpoken: () => void,
  ): Promise<void> | void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read `ssml` (the selection) over and over.
 *
 * @param isCurrent false once this session is stopped or replaced: the loop ends quietly.
 * @param onEnd ends the session, as a one-time reading does when it finishes (an
 *   engine that can't pause stops instead of pausing, which ends it too).
 */
export const speakOnRepeat = (
  speaker: KLibRepeatSpeaker,
  ssml: string | Promise<string>,
  isCurrent: () => boolean,
  onEnd: () => void,
  gapMs = KLIB_REPEAT_GAP_MS,
): void => {
  const again = async () => {
    if (!isCurrent()) return;
    if (speaker.state !== 'playing' && speaker.state !== 'paused') return onEnd();
    await wait(gapMs);
    // Paused (during the pause between readings): read again once playing.
    while (isCurrent() && speaker.state === 'paused') await wait(PAUSED_POLL_MS);
    if (!isCurrent()) return;
    if (speaker.state !== 'playing') return onEnd();
    void speaker.speak(ssml, true, again);
  };
  void speaker.speak(ssml, true, again);
};
