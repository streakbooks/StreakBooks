export const useServerFn = <T>(fn: T): T => fn;
export const createMiddleware = () => ({
  server: <T>(handler: T): T => handler,
});

type FixtureBuilder = {
  middleware: (...args: unknown[]) => FixtureBuilder;
  validator: (...args: unknown[]) => FixtureBuilder;
  inputValidator: (...args: unknown[]) => FixtureBuilder;
  handler: <T>(handler: T) => T;
};

const builder: FixtureBuilder = {
  middleware: () => builder,
  validator: () => builder,
  inputValidator: () => builder,
  handler: <T>(handler: T) => handler,
};

export const createServerFn = (_options?: unknown): FixtureBuilder => builder;
