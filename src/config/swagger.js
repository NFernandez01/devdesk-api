
import "dotenv/config";
import swaggerJsdoc from "swagger-jsdoc";
import path from "node:path";
import { fileURLToPath } from "node:url";

const configDirectory = path.dirname(fileURLToPath(import.meta.url));

const options = {
  definition: {
    openapi: "3.0.3",

    info: {
      title: "DevDesk API",
      version: "1.0.0",
      description: `
REST API for IT support and incident management.

Features:
- JWT authentication
- Role-based authorization
- Incident management
- Technician assignment
- Incident status history
- Pagination, filtering and search
      `
    },

    servers: [
      {
        url: process.env.API_BASE_URL || "http://localhost:3000",
        description: "Development server"
      },
      {
        url: "https://941177b597.execute-api.us-east-2.amazonaws.com",
        description: "Production server (AWS)"
      }
    ],

    tags: [
      {
        name: "Health",
        description: "API health checks"
      },
      {
        name: "Authentication",
        description: "User registration and authentication"
      },
      {
        name: "Incidents",
        description: "Incident management operations"
      },
      {
        name: "Users",
        description: "User administration (admin only)"
      },
      {
        name: "Notifications",
        description: "In-app notifications of the authenticated user"
      },
      {
        name: "Audit",
        description: "Append-only log of administrative actions (admin only)"
      },
      {
        name: "SLA",
        description: "Service level targets by priority"
      }
    ],

    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Enter your JWT access token."
        },
        refreshCookie: {
          type: "apiKey",
          in: "cookie",
          name: "devdesk_refresh",
          description: "HttpOnly refresh token cookie issued by the authentication endpoints."
        }
      },

      schemas: {
        User: {
          type: "object",
          properties: {
            id: {
              type: "string",
              example: "1"
            },
            name: {
              type: "string",
              example: "John Doe"
            },
            email: {
              type: "string",
              format: "email",
              example: "john@example.com"
            },
            role: {
              type: "string",
              enum: ["user", "admin", "technician"],
              example: "user"
            }
          }
        },

        Incident: {
          type: "object",
          properties: {
            id: {
              type: "string",
              example: "15"
            },
            title: {
              type: "string",
              example: "Unable to connect to VPN"
            },
            description: {
              type: "string",
              example: "The VPN connection fails when accessing the company network."
            },
            status: {
              type: "string",
              enum: ["open", "in_progress", "resolved", "closed"],
              example: "open"
            },
            priority: {
              type: "string",
              enum: ["low", "medium", "high", "critical"],
              example: "high"
            },
            created_by: {
              type: "string",
              example: "1"
            },
            assigned_to: {
              type: "string",
              nullable: true,
              example: "3"
            },
            created_by_name: {
              type: "string",
              description: "Name of the creator (list and detail responses).",
              example: "Ana Admin"
            },
            assigned_to_name: {
              type: "string",
              nullable: true,
              description: "Name of the assigned technician (list and detail responses).",
              example: "Tomás Técnico"
            },
            created_at: {
              type: "string",
              format: "date-time"
            },
            updated_at: {
              type: "string",
              format: "date-time"
            },
            first_response_due_at: { type: "string", format: "date-time" },
            resolution_due_at: { type: "string", format: "date-time" },
            first_responded_at: { type: "string", format: "date-time", nullable: true },
            resolved_at: { type: "string", format: "date-time", nullable: true },
            sla: { $ref: "#/components/schemas/IncidentSla" }
          }
        },

        SlaTarget: {
          type: "object",
          properties: {
            due_at: { type: "string", format: "date-time" },
            completed_at: { type: "string", format: "date-time", nullable: true },
            state: {
              type: "string",
              enum: ["on_track", "at_risk", "breached", "met"],
              description: "at_risk: pending, in the last 25% of its time. breached: past due, or completed late."
            }
          }
        },

        IncidentSla: {
          type: "object",
          description: "SLA state computed at response time. First response is the first comment or status change by someone other than the creator; resolution is moving to resolved or closed.",
          properties: {
            state: {
              type: "string",
              enum: ["on_track", "at_risk", "breached", "met"],
              description: "The worst of both targets."
            },
            overdue: { type: "boolean", description: "Active and a pending target is past due." },
            next_due_at: { type: "string", format: "date-time", nullable: true },
            first_response: { $ref: "#/components/schemas/SlaTarget" },
            resolution: { $ref: "#/components/schemas/SlaTarget" }
          }
        },

        SlaPolicy: {
          type: "object",
          properties: {
            id: { type: "string", example: "1" },
            priority: { type: "string", enum: ["low", "medium", "high", "critical"] },
            first_response_minutes: { type: "integer", example: 60 },
            resolution_minutes: { type: "integer", example: 240 },
            updated_at: { type: "string", format: "date-time" }
          }
        },

        QueueCounts: {
          type: "object",
          properties: {
            mine: { type: "integer", description: "Active incidents assigned to me." },
            unassigned: { type: "integer" },
            critical: { type: "integer" },
            pending: { type: "integer", description: "Active, waiting for a first response." },
            overdue: { type: "integer" },
            atRisk: { type: "integer", description: "Active, an SLA target due soon (not overdue yet)." }
          }
        },

        IncidentHistory: {
          type: "object",
          properties: {
            id: {
              type: "string",
              example: "8"
            },
            incident_id: {
              type: "string",
              example: "15"
            },
            changed_by: {
              type: "string",
              example: "3"
            },
            changed_by_name: {
              type: "string",
              example: "Jane Technician"
            },
            old_status: {
              type: "string",
              enum: ["open", "in_progress", "resolved", "closed"]
            },
            new_status: {
              type: "string",
              enum: ["open", "in_progress", "resolved", "closed"]
            },
            changed_at: {
              type: "string",
              format: "date-time"
            }
          }
        },

        IncidentComment: {
          type: "object",
          properties: {
            id: { type: "string", example: "21" },
            incident_id: { type: "string", example: "15" },
            author_id: { type: "string", example: "3" },
            author_name: { type: "string", example: "Jane Technician" },
            author_role: { type: "string", enum: ["admin", "technician", "user"] },
            body: { type: "string", example: "Can you restart the printer and try again?" },
            created_at: { type: "string", format: "date-time" }
          }
        },

        Pagination: {
          type: "object",
          properties: {
            page: {
              type: "integer",
              example: 1
            },
            limit: {
              type: "integer",
              example: 10
            },
            totalItems: {
              type: "integer",
              example: 25
            },
            totalPages: {
              type: "integer",
              example: 3
            },
            hasNextPage: {
              type: "boolean",
              example: true
            },
            hasPreviousPage: {
              type: "boolean",
              example: false
            }
          }
        },

        ErrorResponse: {
          type: "object",
          properties: {
            success: {
              type: "boolean",
              example: false
            },
            message: {
              type: "string",
              description: "English text, kept as a fallback for clients that do not translate codes.",
              example: "Email is already registered"
            },
            code: {
              type: "string",
              description: "Stable error code for clients to translate (for example EMAIL_TAKEN, INVALID_CREDENTIALS, FIELD_TOO_LONG).",
              example: "EMAIL_TAKEN"
            },
            params: {
              type: "object",
              description: "Values the message needs, when any (for example field and max for FIELD_TOO_LONG).",
              additionalProperties: true,
              example: { field: "title", max: 150 }
            }
          }
        },

        AuthRequest: {
          type: "object",
          required: ["email", "password"],
          properties: {
            email: {
              type: "string",
              format: "email",
              example: "john@example.com"
            },
            password: {
              type: "string",
              minLength: 12,
              example: "SecurePassword123"
            }
          }
        },

        RegisterRequest: {
          type: "object",
          required: ["name", "email", "password"],
          properties: {
            name: {
              type: "string",
              maxLength: 100,
              example: "John Doe"
            },
            email: {
              type: "string",
              format: "email",
              maxLength: 150,
              example: "john@example.com"
            },
            password: {
              type: "string",
              minLength: 12,
              example: "SecurePassword123"
            },
            locale: {
              type: "string",
              enum: ["es", "en"],
              description: "Optional interface language chosen during sign-up.",
              example: "es"
            }
          }
        },

        AuthResponse: {
          type: "object",
          properties: {
            success: {
              type: "boolean",
              example: true
            },
            message: {
              type: "string",
              example: "Login successful"
            },
            data: {
              type: "object",
              properties: {
                user: {
                  $ref: "#/components/schemas/User"
                },
                token: {
                  type: "string",
                  description: "JWT access token"
                }
              }
            }
          }
        }
      }
    }
  },
    apis: [
        path.resolve(configDirectory, "../app.js").replace(/\\/g, "/"),
        path.resolve(configDirectory, "../routes/*.js").replace(/\\/g, "/")
    ]
};

const swaggerSpec = swaggerJsdoc(options);

export default swaggerSpec;
