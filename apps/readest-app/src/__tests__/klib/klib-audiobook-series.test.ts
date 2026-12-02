// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { IAudioMetadata } from 'music-metadata';
import { parseKLibSeriesText, readKLibAudioSeries } from '@/services/klib/audiobooks';

const meta = (
  common: Partial<IAudioMetadata['common']>,
  native: IAudioMetadata['native'] = {},
): IAudioMetadata =>
  ({
    common: { track: { no: null, of: null }, disk: { no: null, of: null }, ...common },
    native,
    format: {},
    quality: { warnings: [] },
  }) as unknown as IAudioMetadata;

describe('KLib audiobooks: series from the tags', () => {
  it('reads a SERIES tag with its part', () => {
    expect(
      readKLibAudioSeries(
        meta(
          {},
          {
            'ID3v2.4': [
              { id: 'TXXX:SERIES', value: 'The Expanse' },
              { id: 'TXXX:SERIES-PART', value: '3' },
            ],
          },
        ),
      ),
    ).toEqual({ series: 'The Expanse', seriesIndex: 3 });
    expect(
      readKLibAudioSeries(
        meta(
          {},
          {
            iTunes: [
              { id: '----:com.apple.iTunes:series', value: 'Discworld' },
              { id: '----:com.apple.iTunes:series-part', value: 'Book 12' },
            ],
          },
        ),
      ),
    ).toEqual({ series: 'Discworld', seriesIndex: 12 });
    expect(readKLibAudioSeries(meta({}, { vorbis: [{ id: 'SERIES', value: 'Dune #2' }] }))).toEqual(
      { series: 'Dune', seriesIndex: 2 },
    );
  });

  it('reads the movement tags audiobook tools write the series in', () => {
    expect(
      readKLibAudioSeries(meta({ movement: 'Wheel of Time', movementIndex: { no: 4, of: 14 } })),
    ).toEqual({ series: 'Wheel of Time', seriesIndex: 4 });
  });

  it('reads the grouping tag', () => {
    expect(readKLibAudioSeries(meta({ grouping: 'Harry Potter, Book 3' }))).toEqual({
      series: 'Harry Potter',
      seriesIndex: 3,
    });
    expect(readKLibAudioSeries(meta({ grouping: 'Cosmere' }))).toEqual({ series: 'Cosmere' });
  });

  it('has no series without such tags', () => {
    expect(readKLibAudioSeries(meta({ album: 'A Book', artist: 'Someone' }))).toBeNull();
  });

  it('splits a series name from its number', () => {
    expect(parseKLibSeriesText('Foundation 2')).toEqual({ series: 'Foundation', seriesIndex: 2 });
    expect(parseKLibSeriesText('Foundation (Book 2.5)')).toEqual({
      series: 'Foundation',
      seriesIndex: 2.5,
    });
    expect(parseKLibSeriesText('Saga - Vol. 7')).toEqual({ series: 'Saga', seriesIndex: 7 });
    expect(parseKLibSeriesText('The Witcher')).toEqual({ series: 'The Witcher' });
    expect(parseKLibSeriesText('  ')).toBeNull();
  });
});
