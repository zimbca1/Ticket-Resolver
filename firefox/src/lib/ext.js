// Firefox expõe a API com promessas em `browser`; o Chrome, em `chrome`.
export const ext = globalThis.browser ?? globalThis.chrome;
