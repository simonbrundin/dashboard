FROM mirror.gcr.io/library/node:22-alpine AS builder

RUN apk add --no-cache curl bash && \
    curl -fsSL https://nubjs.com/install.sh | bash

ENV PATH="/root/.nub/bin:${PATH}"

WORKDIR /app

COPY package.json nub.lock ./
RUN nub install

COPY . .

# npx (inte nub) - nub fångar upp anropet och kräver den genererade
# tsconfig.json, som nuxt prepare inte har skapat än.
RUN npx nuxt prepare && npx nuxt build

FROM mirror.gcr.io/library/node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

RUN addgroup -g 1001 -S nodejs && adduser -S nuxt -u 1001

# Install kubectl at runtime (works for both amd64 and arm64). sops + age
# används av Golden Path för att kryptera nya OIDC-hemligheter.
RUN apk add --no-cache curl jq sops age && \
    KUBECTL_VERSION=$(curl -L -s https://dl.k8s.io/release/stable.txt) && \
    ARCH=$(case $(uname -m) in x86_64) echo "amd64" ;; aarch64) echo "arm64" ;; esac) && \
    curl -fsSLO "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${ARCH}/kubectl" && \
    install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl && \
    rm kubectl

# talosctl behövs för Talos-API:t (noder, services, hardware). Utan
# binaryn svarar API:erna tomt och sidan /talos visar alla noder som
# offline. Versionen matchar klustret (v1.14.1).
RUN ARCH=$(case $(uname -m) in x86_64) echo "amd64" ;; aarch64) echo "arm64" ;; esac) && \
    curl -fsSL "https://github.com/siderolabs/talos/releases/download/v1.14.1/talosctl-linux-${ARCH}" \
      -o /usr/local/bin/talosctl && \
    chmod 0755 /usr/local/bin/talosctl

COPY --from=builder /app/.output .output
COPY --from=builder --chown=nuxt:nodejs /app/package.json .

# Ikon-samlingarna måste finnas i runner-steget, annars svarar ikon-API:et
# 404 och SSR hämtar ikonerna från Iconifys CDN.
COPY --from=builder --chown=nuxt:nodejs /app/node_modules/@iconify-json ./node_modules/@iconify-json

USER nuxt

EXPOSE 3000

ENV PORT=3000
ENV HOST=0.0.0.0

CMD ["node", ".output/server/index.mjs"]
