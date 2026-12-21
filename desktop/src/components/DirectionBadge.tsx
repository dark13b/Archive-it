import type { Direction } from '../types/domain';
import type { Translations } from '../i18n/types';

interface DirectionBadgeProps {
  direction: Direction;
  t: Translations;
}

const DIRECTION_STYLES: Record<Direction, { bg: string; color: string; border: string }> = {
  وارد: {
    bg: '#ECFDF3',
    color: '#15803D',
    border: '#BBF7D0',
  },
  صادر: {
    bg: '#EBF3FF',
    color: '#0A58CA',
    border: '#BFDBFE',
  },
  داخلي: {
    bg: '#FFFBEB',
    color: '#B45309',
    border: '#FDE68A',
  },
};

export function DirectionBadge({ direction, t }: DirectionBadgeProps) {
  const style = DIRECTION_STYLES[direction];
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium leading-[18px] whitespace-nowrap"
      style={{
        backgroundColor: style.bg,
        color: style.color,
        border: `1px solid ${style.border}`,
      }}
    >
      {t.directionsShort[direction]}
    </span>
  );
}
