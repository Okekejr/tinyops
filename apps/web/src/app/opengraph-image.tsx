import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = 'TinyOps — The enforcement layer for your dev stack';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#08080c',
          backgroundImage:
            'radial-gradient(ellipse 60% 40% at 50% 50%, rgba(16, 185, 129, 0.18), transparent 70%), radial-gradient(circle at 50% 120%, rgba(5, 150, 105, 0.12), transparent 50%)',
          padding: '64px',
          position: 'relative',
        }}
      >
        <div
          style={{
            display: 'flex',
            fontSize: 88,
            fontWeight: 800,
            letterSpacing: '-0.05em',
            marginBottom: 56,
          }}
        >
          <span style={{ color: '#fafafc' }}>Tiny</span>
          <span style={{ color: '#10b981' }}>Ops</span>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            fontSize: 56,
            fontWeight: 700,
            letterSpacing: '-0.03em',
            color: '#fafafc',
            textAlign: 'center',
            lineHeight: 1.05,
            marginBottom: 28,
          }}
        >
          <span>The enforcement layer</span>
          <span>for your dev stack.</span>
        </div>

        <div
          style={{
            display: 'flex',
            fontSize: 28,
            color: '#a1a1aa',
            textAlign: 'center',
          }}
        >
          Policies as code. AI-powered intelligence.
        </div>

        <div
          style={{
            position: 'absolute',
            bottom: 48,
            display: 'flex',
            fontSize: 22,
            color: '#10b981',
            fontWeight: 500,
            letterSpacing: '0.02em',
          }}
        >
          tinyops.cc
        </div>
      </div>
    ),
    { ...size },
  );
}
