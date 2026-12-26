Users that are managed over HTTP and from the command line.

`deps` is `{ audit(line: string): Promise<void> }`.

- `GET /users` answers the users, `[{ email, role }]`, in the order they were added; none at the start.
- `POST /users` takes `{ email }`, an email address, and answers `201` with `{ email, role: 'member' }`; `409` when there is such a user.

`app.ts` also exports `commands`, an object with two commands for the command line, in the form that the framework runs. They use the same service as the routes.

- `grant <email> --role <role>` sets the role of a user, `member` or `admin`. The email and the role are required. With `--dry` it changes nothing. It returns `{ email, role, changed }`, where `changed` is false when it changed nothing. It fails for a user who does not exist.
- `import <emails...> --role <role>` adds one or more users. The role may be left out and is then `member`. Users who are there already are skipped. It returns how many were added.

An option or an argument that is wrong, missing or unknown is refused before the command has done anything. Every user that is added or changed, from wherever, is one call of `deps.audit` with the text `<email> is <role>`.
