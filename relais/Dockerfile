FROM node:24-alpine
RUN apk add --no-cache rclone ffmpeg
# La puce vidéo Intel (facultative) : le pilote n'existe que sur x86.
RUN [ "$(apk --print-arch)" != x86_64 ] || apk add --no-cache intel-media-driver
WORKDIR /app
COPY agent.js conv.js ./
RUN mkdir state /hls && chown node:node state /hls
USER node
CMD ["node", "agent.js"]
