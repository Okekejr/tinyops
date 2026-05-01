import { Img } from '@react-email/components';
import { colors, fonts } from './styles';

const HEX_BOLT_SVG = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><polygon points="10,1.5 17.4,5.75 17.4,14.25 10,18.5 2.6,14.25 2.6,5.75" fill="none" stroke="${colors.accent}" stroke-width="1.5" stroke-linejoin="round"/><path d="M10.6 3.8L9.1 10.3H10.3L9.4 16.2L10.9 9.7H9.7L10.6 3.8Z" fill="${colors.accent}"/></svg>`;

const hexBoltDataUri = `data:image/svg+xml;base64,${typeof Buffer !== 'undefined' ? Buffer.from(HEX_BOLT_SVG).toString('base64') : ''}`;

interface EmailLogoProps {
  size?: 'sm' | 'md';
}

export function EmailLogo({ size = 'md' }: EmailLogoProps) {
  const fontSize = size === 'md' ? '20px' : '16px';
  const boltSize = size === 'md' ? 18 : 14;
  const diamondSize = size === 'md' ? 4 : 3;

  return (
    <span
      style={{
        fontFamily: fonts.family,
        fontSize,
        fontWeight: 700,
        letterSpacing: '-0.5px',
        display: 'inline-block',
      }}
      aria-label="TinyOps"
    >
      <span style={{ color: colors.textPrimary }}>T</span>
      <span style={{ color: colors.textPrimary, position: 'relative' as const }}>
        <span style={{ visibility: 'hidden' as const }}>i</span>
        <span
          style={{
            position: 'absolute' as const,
            left: '50%',
            top: '0',
            transform: 'translateX(-50%) rotate(45deg)',
            width: `${diamondSize}px`,
            height: `${diamondSize}px`,
            backgroundColor: colors.accent,
            borderRadius: '1px',
            display: 'inline-block',
          }}
        />
        <span
          style={{
            position: 'absolute' as const,
            left: '0',
            bottom: '0',
            color: colors.textPrimary,
          }}
        >
          ı
        </span>
      </span>
      <span style={{ color: colors.textPrimary }}>ny</span>
      <Img
        src={hexBoltDataUri}
        width={boltSize}
        height={boltSize}
        alt="TinyOps"
        style={{
          display: 'inline-block',
          verticalAlign: 'middle',
          margin: '0 1px',
        }}
      />
      <span style={{ color: colors.accent }}>ps</span>
    </span>
  );
}
