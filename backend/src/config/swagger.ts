import swaggerJsdoc from 'swagger-jsdoc';
import { env } from './env.js';

export const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'FlipZo API',
      version: '1.0.0',
      description:
        'FlipZo — Cash ↔ UPI, Ab Ek Match Mein! Hyperlocal Peer-to-Peer Cash and Digital Payment Matching Platform API with AI Concierge support.',
    },
    servers: [{ url: `${env.API_BASE_URL}/api` }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
    paths: {
      '/health': {
        get: {
          tags: ['Health'],
          summary: 'Check server, database, cache, and adapter health',
          responses: { '200': { description: 'Healthy service status' } },
        },
      },
      '/auth/signup': {
        post: {
          tags: ['Auth'],
          summary: 'Register a new USER account',
          responses: { '201': { description: 'Account created with JWT & session cookie' } },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Login with email or mobile number and password',
          responses: { '200': { description: 'Authenticated session' } },
        },
      },
      '/requests': {
        post: {
          tags: ['Exchange Requests'],
          summary: 'Create a CASH_TO_UPI or UPI_TO_CASH request and discover nearby matches',
          security: [{ bearerAuth: [] }],
          responses: { '201': { description: 'Request created and ranked matches returned' } },
        },
      },
      '/matching/invite': {
        post: {
          tags: ['Matching'],
          summary: 'Send a match invitation to a compatible nearby request',
          security: [{ bearerAuth: [] }],
          responses: { '201': { description: 'Invitation created' } },
        },
      },
      '/matches/{matchId}/accept': {
        post: {
          tags: ['Matches'],
          summary: 'Atomically accept a pending match invitation',
          security: [{ bearerAuth: [] }],
          responses: { '200': { description: 'Match accepted and ExchangeRecord created' } },
        },
      },
      '/exchanges/{matchId}/confirm': {
        post: {
          tags: ['Exchanges'],
          summary: 'Submit independent self-reported completion confirmation',
          security: [{ bearerAuth: [] }],
          responses: { '200': { description: 'Confirmation recorded' } },
        },
      },
      '/admin/overview': {
        get: {
          tags: ['Admin'],
          summary: 'Get real-time platform overview metrics (ADMIN/SUPPORT only)',
          security: [{ bearerAuth: [] }],
          responses: { '200': { description: 'Overview metrics & recent audit logs' } },
        },
      },
    },
  },
  apis: [],
});
