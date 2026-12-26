# Stage 1: everything that building needs, the compiler among it. None of it is in the image.
FROM node:24-alpine AS build
WORKDIR /app
# The dependencies before the code: a change of the code alone does not install them again.
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# Stage 2: the image.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/dist ./dist
# The user `node` of the base image, by its number: `runAsNonRoot` in Kubernetes cannot check a name.
# The files belong to root, so the process cannot change its own code.
USER 1000:1000
EXPOSE 3000
# A list, not a line of text: a line starts a shell, and `npm start` starts npm. Either would be
# process 1 in place of node, get the SIGTERM, and not pass it on.
CMD ["node", "dist/main.js"]
