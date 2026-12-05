# The storefront service (track ІМ, phase ІМ4): its own Railway service whose
# root directory is `shop/`. One service serves every store, by path
# (`shop.the-live.shop/<code>`) and later by its own domain (ІМ6).
FROM node:20-alpine AS build
# TEMPORARY (reverted in the next commit): a data-only Railway fork must not start any app.
RUN echo "data-only fork: no app is built" && exit 1
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY public ./public
USER node
CMD ["node", "dist/index.js"]
