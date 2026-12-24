import React from 'react';
import logoDarkUrl from './assets/logo_dark.svg';
import logoLightUrl from './assets/logo_light.svg';

/** The website's logo with “Plugin” after “Captions”, so the two can be told apart. */
export const PluginLogo: React.FC<{ className?: string }> = ({ className = '' }) => (
  <>
    <img
      src={logoLightUrl}
      alt="SubLime Captions Plugin"
      width="2277"
      height="639"
      className={`${className} dark:hidden`}
    />
    <img
      src={logoDarkUrl}
      alt="SubLime Captions Plugin"
      width="2277"
      height="639"
      className={`${className} hidden dark:block dark:brightness-90 dark:saturate-90`}
    />
  </>
);
