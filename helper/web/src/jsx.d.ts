import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'gtk-image': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        'icon-name'?: string;
        size?: number | string;
      };
      'adw-status-page': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        icon?: string;
        iconName?: string;
        title?: string;
        description?: string;
      };
    }
  }
}
