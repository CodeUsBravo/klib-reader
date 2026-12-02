// Pitch-synchronous time-stretch for speech, after the Sonic library by Bill
// Cox (https://github.com/waywardgeek/sonic, Apache-2.0), the method Android's
// ExoPlayer uses for its playback speed.
//
// Web Audio has no pitch-preserved playback rate (`preservesPitch` exists only
// on media elements), so sentence buffers are stretched here before scheduling.
// Tempo > 1 speeds speech up (shorter output); pitch is preserved because
// whole pitch periods are dropped or repeated instead of resampling.
//
// Each step finds the local pitch period with an average magnitude difference
// function (on a ~4 kHz copy, then refined at full rate) and cross-fades two
// consecutive periods into one (speed-up) or adds a cross-faded extra period
// (slow-down), then copies plain input until the next step is due. Working on
// single pitch periods (2.5-15 ms) instead of fixed 40 ms frames keeps short
// sounds such as consonants at 2x and above: the frame-based WSOLA used
// before skipped whole frames and lost words on fast voices.

const MIN_PITCH_HZ = 65;
const MAX_PITCH_HZ = 400;
const AMDF_FREQ = 4000;

interface PitchState {
  prevPeriod: number;
  prevMinDiff: number;
}

// Best (lowest normalized difference) and worst periods in [minP, maxP].
const findPeriodInRange = (
  s: Float32Array,
  start: number,
  minP: number,
  maxP: number,
): { period: number; minDiff: number; maxDiff: number } => {
  let bestPeriod = 0;
  let worstPeriod = 255;
  let minDiff = 1;
  let maxDiff = 0;
  for (let period = minP; period <= maxP; period++) {
    let diff = 0;
    for (let i = 0; i < period; i++) {
      diff += Math.abs(s[start + i]! - s[start + i + period]!);
    }
    if (bestPeriod === 0 || diff * bestPeriod < minDiff * period) {
      minDiff = diff;
      bestPeriod = period;
    }
    if (diff * worstPeriod > maxDiff * period) {
      maxDiff = diff;
      worstPeriod = period;
    }
  }
  return { period: bestPeriod, minDiff: minDiff / bestPeriod, maxDiff: maxDiff / worstPeriod };
};

const findPitchPeriod = (
  input: Float32Array,
  pos: number,
  sampleRate: number,
  minPeriod: number,
  maxPeriod: number,
  down: Float32Array,
  state: PitchState,
): number => {
  const skip = sampleRate > AMDF_FREQ ? Math.floor(sampleRate / AMDF_FREQ) : 1;
  let found: { period: number; minDiff: number; maxDiff: number };
  if (skip === 1) {
    found = findPeriodInRange(input, pos, minPeriod, maxPeriod);
  } else {
    const n = Math.floor((2 * maxPeriod) / skip);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      const base = pos + i * skip;
      for (let j = 0; j < skip; j++) sum += input[base + j]!;
      down[i] = sum / skip;
    }
    const coarse = findPeriodInRange(
      down,
      0,
      Math.floor(minPeriod / skip),
      Math.floor(maxPeriod / skip),
    );
    const center = coarse.period * skip;
    found = findPeriodInRange(
      input,
      pos,
      Math.max(minPeriod, center - 4 * skip),
      Math.min(maxPeriod, center + 4 * skip),
    );
  }
  // Keep the previous period when this one matches much worse (a noisy or
  // unvoiced stretch), which avoids audible jumps between periods.
  const { period, minDiff, maxDiff } = found;
  let usePrev = false;
  if (minDiff !== 0 && state.prevPeriod !== 0) {
    usePrev = !(maxDiff > minDiff * 3) && !(minDiff * 2 <= state.prevMinDiff * 3);
  }
  const result = usePrev ? state.prevPeriod : period;
  state.prevMinDiff = minDiff;
  state.prevPeriod = period;
  return result;
};

// out[o..o+n) = rampDown faded out + rampUp faded in.
const overlapAdd = (
  out: Float32Array,
  o: number,
  n: number,
  input: Float32Array,
  rampDown: number,
  rampUp: number,
) => {
  for (let i = 0; i < n; i++) {
    out[o + i] = (input[rampDown + i]! * (n - i) + input[rampUp + i]! * i) / n;
  }
};

export const timeStretch = (
  input: Float32Array,
  sampleRate: number,
  tempo: number,
): Float32Array => {
  const minPeriod = Math.floor(sampleRate / MAX_PITCH_HZ);
  const maxPeriod = Math.floor(sampleRate / MIN_PITCH_HZ);
  const maxRequired = 2 * maxPeriod;
  if (!(tempo > 0) || tempo === 1 || input.length < maxRequired) {
    return input.slice();
  }

  // Zero padding lets the last real samples be processed like the rest; the
  // output is cut back to the exact target length at the end.
  const padded = new Float32Array(input.length + 2 * maxRequired);
  padded.set(input);
  const target = Math.round(input.length / tempo);
  const out = new Float32Array(Math.ceil(padded.length / Math.min(tempo, 1)) + 2 * maxRequired);
  const down = new Float32Array(Math.ceil(maxRequired / 2) + 1);
  const state: PitchState = { prevPeriod: 0, prevMinDiff: 0 };

  let pos = 0;
  let outPos = 0;
  let remainingToCopy = 0;
  while (pos + maxRequired <= padded.length && outPos < target) {
    if (remainingToCopy > 0) {
      const n = Math.min(remainingToCopy, maxRequired);
      out.set(padded.subarray(pos, pos + n), outPos);
      outPos += n;
      pos += n;
      remainingToCopy -= n;
      continue;
    }
    const period = findPitchPeriod(padded, pos, sampleRate, minPeriod, maxPeriod, down, state);
    if (tempo > 1) {
      let newSamples: number;
      if (tempo >= 2) {
        newSamples = Math.floor(period / (tempo - 1));
      } else {
        newSamples = period;
        remainingToCopy = Math.floor((period * (2 - tempo)) / (tempo - 1));
      }
      overlapAdd(out, outPos, newSamples, padded, pos, pos + period);
      outPos += newSamples;
      pos += period + newSamples;
    } else {
      let newSamples: number;
      if (tempo < 0.5) {
        newSamples = Math.floor((period * tempo) / (1 - tempo));
      } else {
        newSamples = period;
        remainingToCopy = Math.floor((period * (2 * tempo - 1)) / (1 - tempo));
      }
      out.set(padded.subarray(pos, pos + period), outPos);
      overlapAdd(out, outPos + period, newSamples, padded, pos + period, pos);
      outPos += period + newSamples;
      pos += newSamples;
    }
  }

  const result = new Float32Array(target);
  result.set(out.subarray(0, Math.min(outPos, target)));
  return result;
};
