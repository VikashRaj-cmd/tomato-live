const errorResponse = {
  description: 'Consistent API error envelope',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  },
};

const bearer = [{ bearerAuth: [] }];

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '1.0.0',
    description:
      'Order dispatch and live tracking backend. Mandatory contract, evaluation hooks, signed payment webhook, grounded AI support and SSE tracking.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['success', 'error'],
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Invalid request body' },
              details: { type: 'array', items: {} },
            },
          },
        },
      },
      SuccessResponse: {
        type: 'object',
        required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: {},
        },
      },
      Point: {
        type: 'object',
        required: ['lat', 'lng'],
        properties: {
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -180, maximum: 180 },
        },
      },
      OrderItem: {
        type: 'object',
        required: ['name', 'quantity', 'unitPrice'],
        properties: {
          name: { type: 'string' },
          quantity: { type: 'integer', minimum: 1 },
          unitPrice: { type: 'integer', minimum: 0 },
        },
      },
      Order: {
        type: 'object',
        required: ['id', 'status', 'total', 'restaurantId', 'customerId'],
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
          },
          total: { type: 'integer', minimum: 0 },
          paymentStatus: { type: 'string', enum: ['PENDING', 'SUCCEEDED', 'FAILED'] },
          restaurantId: { type: 'string' },
          customerId: { type: 'string' },
          assignedRiderId: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      OfferRef: {
        type: 'object',
        required: ['offer_id', 'order_id'],
        properties: {
          offer_id: { type: 'string' },
          order_id: { type: 'string' },
        },
      },
      EvalActor: {
        type: 'object',
        required: ['id', 'token'],
        properties: {
          id: { type: 'string' },
          token: { type: 'string' },
          capacity: { type: 'integer' },
        },
      },
      EvalActorsResponse: {
        type: 'object',
        required: ['riders', 'restaurants', 'customers'],
        properties: {
          riders: { type: 'array', items: { $ref: '#/components/schemas/EvalActor' } },
          restaurants: { type: 'array', items: { $ref: '#/components/schemas/EvalActor' } },
          customers: { type: 'array', items: { $ref: '#/components/schemas/EvalActor' } },
        },
      },
      DelayAssessment: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            enum: [
              'RESTAURANT_PREPARATION_DELAY',
              'RIDER_ASSIGNMENT_DELAY',
              'RIDER_TRAVEL_DELAY',
              'PAYMENT_DELAY',
              'UNKNOWN',
            ],
          },
          delay_minutes: { type: 'integer' },
          is_delayed: { type: 'boolean' },
          evidence: { type: 'string' },
        },
      },
    },
  },
  paths: {
    '/api/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness check',
        responses: { 200: { description: 'API is running' } },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a customer, restaurant or rider',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password'],
                properties: {
                  name: { type: 'string', minLength: 2, maxLength: 80 },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 8, maxLength: 128 },
                  role: { type: 'string', enum: ['CUSTOMER', 'RESTAURANT', 'RIDER'] },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Registered' }, 400: errorResponse, 409: errorResponse },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Obtain a JWT token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'JWT token' }, 401: errorResponse },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current authenticated user',
        security: bearer,
        responses: { 200: { description: 'User profile' }, 401: errorResponse },
      },
    },
    '/api/auth/admin/ping': {
      get: {
        tags: ['Auth'],
        summary: 'Admin-only health check',
        security: bearer,
        responses: { 200: { description: 'OK' }, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Create an order idempotently (Idempotency-Key required)',
        security: bearer,
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string' },
            description: 'Unique key per customer order creation attempt',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['restaurantId'],
                properties: {
                  restaurantId: { type: 'string' },
                  items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
                  total: { type: 'integer', minimum: 0 },
                  amount: { type: 'integer', minimum: 0 },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Order created (existing order returned for repeated Idempotency-Key)', content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } } },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Get an order by id (authorization enforced)',
        security: bearer,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Order JSON includes id, status and total' },
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        tags: ['Orders'],
        summary: 'Transition order status (legal transitions only)',
        security: bearer,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: {
                    type: 'string',
                    enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
                  },
                  reason: { type: 'string', maxLength: 200 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Updated order', content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } } },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        tags: ['Tracking'],
        summary: 'Subscribe to live rider location, status and ETA via Server-Sent Events',
        security: bearer,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'text/event-stream: snapshot, location, status and heartbeat events',
            content: { 'text/event-stream': { schema: { type: 'string' } } },
          },
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        tags: ['Riders'],
        summary: 'Ingest rider GPS ping (stored in Redis GEO)',
        security: bearer,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Point' } } },
        },
        responses: { 200: { description: 'Location stored' }, 400: errorResponse, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        tags: ['Dispatch'],
        summary: 'List active dispatch offers for a rider',
        security: bearer,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'Active offers',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['success', 'data', 'offers'],
                  properties: {
                    success: { type: 'boolean' },
                    data: { type: 'array', items: {} },
                    offers: { type: 'array', items: { $ref: '#/components/schemas/OfferRef' } },
                  },
                },
              },
            },
          },
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        tags: ['Dispatch'],
        summary: 'Accept an offer within 30 seconds (atomic, capacity-safe)',
        security: bearer,
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Assignment confirmed' }, 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse },
      },
    },
    '/api/payments/webhook': {
      post: {
        tags: ['Payments'],
        summary: 'Signed mock provider webhook (HMAC-SHA256, idempotent)',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            schema: { type: 'string', example: 't=1700000000,v1=<hex hmac sha256 of t.rawBody>' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['id', 'type', 'data'],
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string', enum: ['payment.succeeded'] },
                  data: {
                    type: 'object',
                    required: ['order_id', 'amount'],
                    properties: { order_id: { type: 'string' }, amount: { type: 'integer', minimum: 0 } },
                  },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Processed idempotently' }, 400: errorResponse, 409: errorResponse },
      },
    },
    '/api/support/ask': {
      post: {
        tags: ['AI Support'],
        summary: 'Answer grounded questions from real order data via tool calls',
        security: bearer,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: { type: 'string', minLength: 3, maxLength: 500 },
                  order_id: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Grounded answer with tools_called and evidence' }, 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse },
      },
    },
    '/api/support/delays': {
      get: {
        tags: ['AI Support'],
        summary: 'Admin-only ops delay classification',
        security: bearer,
        responses: {
          200: { description: 'Classified delayed orders (count and delays)', content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } } },
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    '/api/eval/actors': {
      post: {
        tags: ['Evaluation'],
        summary: 'Create test actors near a location (requires ENABLE_EVAL_ENDPOINTS=true)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['riders', 'restaurants', 'customers', 'near'],
                properties: {
                  riders: { type: 'integer', minimum: 1, maximum: 500 },
                  restaurants: { type: 'integer', minimum: 1, maximum: 500 },
                  customers: { type: 'integer', minimum: 1, maximum: 500 },
                  near: { $ref: '#/components/schemas/Point' },
                  rider_capacity: { type: 'integer', minimum: 1, maximum: 20, default: 2 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Created actors', content: { 'application/json': { schema: { $ref: '#/components/schemas/EvalActorsResponse' } } } },
           400: errorResponse,
           404: errorResponse,
        },
      },
    },
    '/api/eval/stats': {
      get: {
        tags: ['Evaluation'],
        summary: 'Aggregate dispatch safety statistics',
        responses: { 200: { description: 'Totals, duplicate assignments and capacity violations' }, 404: errorResponse },
      },
    },
  },
};
