import React from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { clampExtraDim } from '../utils/klibExtraDim';

/**
 * KLib Reader: the black layer behind "Extra Dim" (utils/klibExtraDim.ts).
 * It covers the whole reader, toolbars included, and lets every tap through.
 */
const KLibDimOverlay: React.FC = () => {
  const level = useSettingsStore((s) => clampExtraDim(s.settings.klibExtraDim));
  if (!level) return null;
  return (
    <div
      aria-hidden='true'
      data-testid='klib-dim-overlay'
      className='pointer-events-none fixed inset-0 z-[9999] bg-black'
      style={{ opacity: level / 100 }}
    />
  );
};

export default KLibDimOverlay;
