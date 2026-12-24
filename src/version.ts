// Versão do app. Fonte única: campo "version" do package.json, injetado
// no build pelo vite.config.ts como __APP_VERSION__.
export const APP_VERSION: string = __APP_VERSION__;

export const APP_VERSION_LABEL = `v${APP_VERSION}`;
