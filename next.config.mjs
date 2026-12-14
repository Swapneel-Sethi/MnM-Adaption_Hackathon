/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    outputFileTracingIncludes: {
      "/api/fires": ["./data/**/*", "./public/data/**/*"],
    },
  },
};

export default nextConfig;
