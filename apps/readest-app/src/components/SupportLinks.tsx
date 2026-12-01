import { FaGithub } from 'react-icons/fa';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import Link from './Link';
import { KLIB_SOURCE_URL } from '@/klib';

const SupportLinks = () => {
  const _ = useTranslation();
  const iconSize = useResponsiveSize(24);

  // KLib Reader: only KLib's own repository; Readest's Discord and Reddit are not KLib's community.
  if (!KLIB_SOURCE_URL) return null;
  return (
    <div className='my-2 flex flex-col items-center gap-2'>
      <p className='text-neutral-content text-sm'>{_('Get Help from the Readest Community')}</p>
      <div className='flex gap-4'>
        <Link
          href={KLIB_SOURCE_URL}
          className='flex items-center gap-2 rounded-full bg-gray-800 p-1.5 text-white transition-colors hover:bg-gray-700'
          title='GitHub'
          aria-label='GitHub'
        >
          <FaGithub size={iconSize} />
        </Link>
      </div>
    </div>
  );
};

export default SupportLinks;
