// The public types of `hinojs/postgres`. Written by `pnpm api:update`: do not edit.

// export ConstraintErrors
type ConstraintErrors = Record<string, string | ((error: unknown) => HttpException | Response)>;

// export databaseErrors
declare function databaseErrors(constraints?: ConstraintErrors): ErrorMapper;
