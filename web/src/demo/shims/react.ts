// Demo build loads React from a CDN (window.React); these shims let the app import it normally.
const R = (window as any).React;
export default R;
export const { useState, useEffect, useCallback, useRef, useMemo, useLayoutEffect, memo, Fragment, createElement } = R;
