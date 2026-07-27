/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: {
      bodySizeLimit: '8gb',
    },
    middlewareClientMaxBodySize: '8gb', 
  },
  serverExternalPackages: ['socket.io', 'mssql', 'archiver'],
};

module.exports = nextConfig;