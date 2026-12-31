import React from 'react';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

export type IconName =
  | 'home'
  | 'accounts'
  | 'invoices'
  | 'products'
  | 'warehouse'
  | 'more'
  | 'fingerprint'
  | 'shield'
  | 'lock'
  | 'mail'
  | 'check';

function renderIcon(name: IconName, color: string) {
  switch (name) {
    case 'home':
      return (
        <>
          <Path d="M3 10.6 12 3.2l9 7.4" />
          <Path d="M5.3 9.5V20.8h13.4V9.5" />
          <Path d="M9.6 20.8v-6h4.8v6" />
        </>
      );
    case 'accounts':
      return (
        <>
          <Circle cx="9" cy="8" r="3.2" />
          <Path d="M2.6 20c0-3.3 2.9-5.5 6.4-5.5s6.4 2.2 6.4 5.5" />
          <Path d="M16 5a3 3 0 0 1 0 6" />
          <Path d="M17.6 14.8c2.3.5 3.8 2.3 3.8 5" />
        </>
      );
    case 'invoices':
      return (
        <>
          <Path d="M6 2.8h12v18.4l-2.4-1.6-2.4 1.6-2.4-1.6-2.4 1.6L6 21.2z" />
          <Line x1="9" y1="7.5" x2="15" y2="7.5" />
          <Line x1="9" y1="11.5" x2="15" y2="11.5" />
          <Line x1="9" y1="15.5" x2="13" y2="15.5" />
        </>
      );
    case 'products':
      return (
        <>
          <Path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
          <Circle cx="7.8" cy="7.8" r="1.4" />
        </>
      );
    case 'warehouse':
      return (
        <>
          <Path d="M2.5 21V8.2L12 3.4l9.5 4.8V21" />
          <Path d="M3 21h18" />
          <Path d="M6.5 21v-7.8h11V21" />
          <Line x1="6.5" y1="17" x2="17.5" y2="17" />
          <Path d="M10.2 21v-4.4h3.6V21" />
        </>
      );
    case 'more':
      return (
        <>
          <Line x1="4" y1="7" x2="20" y2="7" />
          <Line x1="4" y1="12" x2="20" y2="12" />
          <Line x1="4" y1="17" x2="20" y2="17" />
        </>
      );
    case 'fingerprint':
      return (
        <>
          <Path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" />
          <Path d="M3.5 12A8.5 8.5 0 0 1 8 4.5" />
          <Path d="M12 7.2a4.8 4.8 0 0 1 4.8 4.8c0 3.2-1 5.9-2.6 8" />
          <Path d="M7.2 12A4.8 4.8 0 0 1 10.5 7.5" />
          <Path d="M12 10.8a1.3 1.3 0 0 0-1.3 1.3c0 2.7-.6 5.2-2 7.4" />
          <Path d="M12 14.7c0 2-.5 3.9-1.4 5.5" />
          <Path d="M4 15.4c.9-1 1.3-2.2 1.3-3.4" />
        </>
      );
    case 'shield':
      return (
        <>
          <Path d="M12 3 4.5 6v5.5c0 4.6 3.1 7.9 7.5 9.5 4.4-1.6 7.5-4.9 7.5-9.5V6L12 3z" />
          <Path d="m8.8 12 2.2 2.2 4.2-4.3" />
        </>
      );
    case 'lock':
      return (
        <>
          <Rect x="5" y="10.5" width="14" height="10" rx="2.4" />
          <Path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
          <Circle cx="12" cy="15.5" r="1.2" />
        </>
      );
    case 'mail':
      return (
        <>
          <Rect x="3" y="5" width="18" height="14" rx="2.5" />
          <Path d="m4 7.2 8 6 8-6" />
        </>
      );
    case 'check':
      return <Path d="m5 12.5 4.3 4.3L19 7" />;
    default:
      return <Circle cx="12" cy="12" r="8" />;
  }
}

export function Icon({
  name,
  size = 22,
  color = '#0f172a',
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {renderIcon(name, color)}
    </Svg>
  );
}
