interface FavoriteHeartIconProps {
  active?: boolean;
  className?: string;
}

export function FavoriteHeartIcon({
  active = false,
  className = 'w-4 h-4',
}: FavoriteHeartIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12.2 19.65c-.12.1-.28.1-.4 0C7.1 16.05 3.25 12.6 3.25 8.55 3.25 5.6 5.5 3.5 8.2 3.5c1.58 0 3.05.78 3.8 2.02.75-1.24 2.22-2.02 3.8-2.02 2.7 0 4.95 2.1 4.95 5.05 0 1.48-.52 2.86-1.45 4.18"
        fill={active ? 'currentColor' : 'currentColor'}
        fillOpacity={active ? 1 : 0.92}
      />
      <circle
        cx="17.5"
        cy="17.25"
        r="4.75"
        fill={active ? '#090B10' : '#090B10'}
        stroke="currentColor"
        strokeWidth="1.35"
      />
      {active ? (
        <path
          d="M15.65 17.3l1.25 1.25 2.55-2.6"
          stroke="#FFFFFF"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M17.5 15.1v4.3M15.35 17.25h4.3"
          stroke="#FFFFFF"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
