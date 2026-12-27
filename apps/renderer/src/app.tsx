import {
  loopbackPaths,
  type DisplayState,
  type Locale,
} from '@lumora/contracts';
import { PortraitDisplay, Slate } from '@lumora/display';
import { Component, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Picture } from './playback.ts';

export interface AppProps {
  /** Null shows the renderer's own slate. */
  state: DisplayState | null;
  locale: Locale | null;
  instant: number;
  picture: Picture;
  onCrash: () => void;
}

export function App({ state, locale, instant, picture, onCrash }: AppProps) {
  const slate = <Slate locale={locale} />;
  if (!state) return slate;
  return (
    <CrashBoundary fallback={slate} onCrash={onCrash}>
      <PortraitDisplay
        state={state}
        instant={instant}
        mediaUrl={loopbackPaths.media}
        media={
          picture === 'branding' ? null : <PictureFrame picture={picture} />
        }
      />
    </CrashBoundary>
  );
}

function PictureFrame({ picture }: { picture: HTMLElement | 'blank' }) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    frame.current?.replaceChildren(...(picture === 'blank' ? [] : [picture]));
  }, [picture]);
  return <div className="picture" ref={frame} />;
}

/** An unexpected error shows the slate instead of an empty page. */
class CrashBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
  onCrash: () => void;
}> {
  override state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  override componentDidCatch() {
    this.props.onCrash();
  }

  override render() {
    return this.state.crashed ? this.props.fallback : this.props.children;
  }
}
