// The public types of `hinojs/tasks`. Written by `pnpm api:update`: do not edit.

// export Command
interface Command<Result = unknown> {
    readonly description?: string | undefined;
    readonly options?: Record<string, CommandOption> | undefined;
    readonly positionals?: readonly string[] | undefined;
    readonly args?: StandardSchemaV1 | undefined;
    run(args: any, context: TaskContext): Result;
}

// export CommandDefinition
interface CommandDefinition<Args, Result = unknown> {
    description?: string;
    options?: Record<string, CommandOption>;
    positionals?: readonly string[];
    run(args: Args, context: TaskContext): Result;
}

// export CommandOption
interface CommandOption {
    type: 'string' | 'boolean';
    multiple?: boolean;
    short?: string;
}

// export RawArgs
type RawArgs = Record<string, string | boolean | (string | boolean)[] | undefined>;

// export TaskContext
interface TaskContext {
    readonly app: App;
    readonly signal: AbortSignal;
}

// export UsageError
declare class UsageError extends Error {
    name: string;
}

// export command
declare function command<S extends StandardSchemaV1, const O extends Record<string, CommandOption> = Record<never, CommandOption>, const P extends readonly string[] = readonly [], Result = unknown>(definition: CommandDefinition<StandardSchemaV1.InferOutput<S>, Result> & {
    options?: O;
    positionals?: P;
    args: S & SameNames<StandardSchemaV1.InferInput<S>, Declared<O, P>>;
}): Command<Result>;
declare function command<Result = unknown>(definition: CommandDefinition<RawArgs, Result> & {
    args?: undefined;
}): Command<Result>;

// export consoleCommand
declare const consoleCommand: Command;

// export runCommand
declare function runCommand<Result>(app: App, definition: Command<Result>, argv?: readonly string[], signal?: AbortSignal): Promise<Awaited<Result>>;

// export runCommands
declare function runCommands(options: AppOptions, commands: Record<string, Command>, argv?: readonly string[]): Promise<void>;

// export runTask
declare function runTask(options: AppOptions, task: (context: TaskContext) => unknown): Promise<void>;

// internal Declared
type Declared<O, P extends readonly string[]> = keyof O | (P[number] extends infer Name ? (Name extends `${infer Rest}...` ? Rest : Name) : never);

// internal KeysOf
type KeysOf<T> = T extends unknown ? (T extends Record<string, never> ? never : keyof T) : never;

// internal SameNames
type SameNames<In, Names> = unknown extends In ? unknown : string extends KeysOf<In> ? unknown : string extends Names ? unknown : ([Exclude<KeysOf<In>, Names>] extends [never] ? unknown : {
    'hino: in the schema, not declared': Exclude<KeysOf<In>, Names>;
}) & ([Exclude<Names, KeysOf<In>>] extends [never] ? unknown : {
    'hino: declared, not in the schema': Exclude<Names, KeysOf<In>>;
});

// external StandardSchemaV1 from '@standard-schema/spec'
