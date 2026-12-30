FROM node:24-alpine
RUN apk add --no-cache ffmpeg curl \
 && f="yt-dlp_musllinux$(apk --print-arch | sed -n 's/^aarch64$/_aarch64/p')" \
 && curl -fsSL -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$f" \
 && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS \
    | grep " $f\$" | sed "s#$f#/usr/local/bin/yt-dlp#" | sha256sum -c - \
 && chmod 755 /usr/local/bin/yt-dlp
WORKDIR /app
COPY server.js index.html hors-ligne.html ./
COPY srv ./srv
COPY js ./js
COPY css ./css
COPY avatars ./avatars
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=4173 BOSTREAM_DATA=/data
EXPOSE 4173
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:4173/api/setup/state || exit 1
CMD ["node", "server.js"]
