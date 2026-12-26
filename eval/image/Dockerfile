# The container in which a model's answer is compiled and run. eval/src/docker.ts makes the build
# context and says which files are in it; the hidden tests are not. The base image is pinned by its
# digest and every package by the repository's lockfile.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG PNPM
RUN npm install --global --no-fund --no-audit pnpm@${PNPM}
WORKDIR /app
COPY repo/ ./
RUN pnpm install --frozen-lockfile --ignore-scripts && rm -rf packages pnpm-lock.yaml pnpm-workspace.yaml /root/.cache /root/.local/share/pnpm
COPY hinojs.tgz /tmp/hinojs.tgz
RUN mkdir node_modules/hinojs && tar -xzf /tmp/hinojs.tgz --strip-components=1 -C node_modules/hinojs && rm /tmp/hinojs.tgz
# Last, for the repository's package.json is named hinojs too and would stand in front of the package.
COPY app/ ./
RUN mkdir answer out
