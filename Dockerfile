FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY index.html server.mjs ./
ENV HOST=0.0.0.0 STUDIO_DATA=/data
CMD ["node","server.mjs"]
