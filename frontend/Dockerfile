FROM node:20-alpine

WORKDIR /app
# BACKEND_URL is consumed at *runtime* by Next.js rewrites (not baked in).
# Set it in Railway → frontend service → environment variables.
ARG BACKEND_URL=http://localhost:8000
ENV BACKEND_URL=$BACKEND_URL
COPY package.json ./
RUN npm install

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

EXPOSE 3000
CMD ["npm", "run", "start"]