FROM node:22-alpine
WORKDIR /app
COPY index.html server.mjs ./
ENV HOST=0.0.0.0 STUDIO_DATA=/data
CMD ["node","server.mjs"]
