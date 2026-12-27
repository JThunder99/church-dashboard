const R = (window as any).React;
export const Fragment = R.Fragment;
export function jsx(type: any, props: any, key?: any) {
  const { children, ...rest } = props ?? {};
  return children === undefined ? R.createElement(type, { ...rest, key }) : R.createElement(type, { ...rest, key }, children);
}
export const jsxs = (type: any, props: any, key?: any) => {
  const { children, ...rest } = props ?? {};
  return R.createElement(type, { ...rest, key }, ...(children ?? []));
};
