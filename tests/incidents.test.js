import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

let server;
let baseUrl;
let userId;
let authToken;
let secondUserId;
let secondAuthToken;
let adminToken;
let technicianId;
let createdIncidentId;
let secondCreatedIncidentId;
let secondTechnicianId;
let technicianToken;
let secondTechnicianToken;
let temporaryUserIds = [];
let adminId;

before(async () => {
  const uniqueSuffix = Date.now();

  // Creamos usuarios temporales para las pruebas.
  async function createTestUser(name, role, emailPrefix) {
    const result = await pool.query(
      `
        INSERT INTO users (name, email, password_hash, role)
        VALUES ($1, $2, $3, $4)
        RETURNING id, role;
      `,
      [
        name,
        `${emailPrefix}-${uniqueSuffix}@devdesk.local`,
        "integration-test-hash",
        role
      ]
    );

    temporaryUserIds.push(result.rows[0].id);

    return result.rows[0];
  }

  // Usuario normal 1.
  const firstUser = await createTestUser(
    "Integration Test User",
    "user",
    "user"
  );

  userId = firstUser.id;

  authToken = jwt.sign(
    {
      sub: String(userId),
      role: firstUser.role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  // Usuario normal 2.
  const secondUser = await createTestUser(
    "Second Integration Test User",
    "user",
    "second-user"
  );

  secondUserId = secondUser.id;

  secondAuthToken = jwt.sign(
    {
      sub: String(secondUserId),
      role: secondUser.role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  // Administrador temporal.
  const admin = await createTestUser(
    "Integration Test Admin",
    "admin",
    "admin"
  );

  adminId = admin.id;

  adminToken = jwt.sign(
    {
      sub: String(admin.id),
      role: admin.role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  // Técnico temporal 1.
  const technicianResult = await createTestUser(
    "Integration Test Technician",
    "technician",
    "technician"
  );

  technicianId = technicianResult.id;

  technicianToken = jwt.sign(
    {
      sub: String(technicianId),
      role: "technician"
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  // Técnico temporal 2.
  const secondTechnicianResult = await createTestUser(
    "Second Integration Test Technician",
    "technician",
    "technician-second"
  );

  secondTechnicianId = secondTechnicianResult.id;

  secondTechnicianToken = jwt.sign(
    {
      sub: String(secondTechnicianId),
      role: "technician"
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  // Iniciamos Express en un puerto disponible.
  server = app.listen(0);

  await new Promise((resolve) => {
    server.once("listening", resolve);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  // Eliminamos los incidentes creados durante el test.
  const incidentIds = [
    createdIncidentId,
    secondCreatedIncidentId
  ].filter(Boolean);

  if (incidentIds.length > 0) {
    await pool.query(
      "DELETE FROM incidents WHERE id = ANY($1::BIGINT[])",
      [incidentIds]
    );
  }

  // Eliminamos todos los usuarios temporales.
  if (temporaryUserIds.length > 0) {
    await pool.query(
      "DELETE FROM users WHERE id = ANY($1::BIGINT[])",
      [temporaryUserIds]
    );
  }

  // Cerramos el servidor.
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  // Cerramos el pool de PostgreSQL.
  await pool.end();
});

test("Incidents API integration", async () => {
  // 1. Verificar health check.
  const healthResponse = await fetch(`${baseUrl}/health`);

  assert.equal(healthResponse.status, 200);

  // Headers del primer usuario.
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${authToken}`
  };

  // Headers del segundo usuario.
  const secondUserHeaders = {
    Authorization: `Bearer ${secondAuthToken}`
  };

  // Headers del administrador.
  const adminHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${adminToken}`
  };

  // Headers del primer técnico.
  const technicianHeaders = {
    Authorization: `Bearer ${technicianToken}`
  };

  // Headers del segundo técnico.
  const secondTechnicianHeaders = {
    Authorization: `Bearer ${secondTechnicianToken}`
  };

  // 2. Verificar validación de datos.
  const invalidResponse = await fetch(`${baseUrl}/incidents`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      description: "Missing title"
    })
  });

  assert.equal(invalidResponse.status, 400);

  // 3. Crear un incidente como primer usuario.
  const createResponse = await fetch(`${baseUrl}/incidents`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      title: "Test automated incident",
      description: "Created during integration testing",
      priority: "high"
    })
  });

  assert.equal(createResponse.status, 201);

  const createdData = await createResponse.json();

  createdIncidentId = createdData.data.id;

  assert.equal(
    createdData.data.title,
    "Test automated incident"
  );

  // 4. El primer usuario puede consultar su incidente.
  const findResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}`,
    { headers: authHeaders }
  );

  assert.equal(findResponse.status, 200);

  const foundData = await findResponse.json();

  assert.equal(foundData.data.id, createdIncidentId);

  // 5. El segundo usuario NO puede consultar el incidente ajeno.
  const unauthorizedAccessResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}`,
    { headers: secondUserHeaders }
  );

  assert.equal(unauthorizedAccessResponse.status, 404);

  const unauthorizedAccessData = await unauthorizedAccessResponse.json();

  assert.equal(
    unauthorizedAccessData.message,
    "Incident not found"
  );

  // 6. El administrador SÍ puede consultar el incidente ajeno.
  const adminAccessResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}`,
    { headers: adminHeaders }
  );

  assert.equal(adminAccessResponse.status, 200);

  const adminAccessData = await adminAccessResponse.json();

  assert.equal(adminAccessData.data.id, createdIncidentId);

  // 7. El administrador puede consultar el listado global.
  const adminListResponse = await fetch(
    `${baseUrl}/incidents`,
    { headers: adminHeaders }
  );

  assert.equal(adminListResponse.status, 200);

  const adminListData = await adminListResponse.json();

  assert.ok(Array.isArray(adminListData.data));

  assert.ok(
    adminListData.data.some(
      (incident) => incident.id === createdIncidentId
    )
  );

  // 8. Crear un segundo incidente para probar la paginación.
  const secondCreateResponse = await fetch(`${baseUrl}/incidents`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      title: "Second pagination test incident",
      description: "Created to test pagination",
      priority: "low"
    })
  });

  assert.equal(secondCreateResponse.status, 201);

  const secondCreatedData = await secondCreateResponse.json();

  secondCreatedIncidentId = secondCreatedData.data.id;

  // 9. La primera página debe devolver un incidente.
  const firstPageResponse = await fetch(
    `${baseUrl}/incidents?page=1&limit=1`,
    { headers: authHeaders }
  );

  assert.equal(firstPageResponse.status, 200);

  const firstPageData = await firstPageResponse.json();

  assert.equal(firstPageData.data.length, 1);
  assert.equal(firstPageData.pagination.page, 1);
  assert.equal(firstPageData.pagination.limit, 1);
  assert.equal(firstPageData.pagination.totalItems, 2);
  assert.equal(firstPageData.pagination.totalPages, 2);
  assert.equal(firstPageData.pagination.hasNextPage, true);
  assert.equal(firstPageData.pagination.hasPreviousPage, false);

  // 10. La segunda página debe devolver el otro incidente.
  const secondPageResponse = await fetch(
    `${baseUrl}/incidents?page=2&limit=1`,
    { headers: authHeaders }
  );

  assert.equal(secondPageResponse.status, 200);

  const secondPageData = await secondPageResponse.json();

  assert.equal(secondPageData.data.length, 1);
  assert.equal(secondPageData.pagination.page, 2);
  assert.equal(secondPageData.pagination.totalItems, 2);
  assert.equal(secondPageData.pagination.totalPages, 2);
  assert.equal(secondPageData.pagination.hasNextPage, false);
  assert.equal(secondPageData.pagination.hasPreviousPage, true);

  // Verificar que ambas páginas contienen incidentes diferentes.
  assert.notEqual(
    firstPageData.data[0].id,
    secondPageData.data[0].id
  );

  // 11. Filtrar incidentes por estado.
  const statusFilterResponse = await fetch(
    `${baseUrl}/incidents?status=open`,
    { headers: authHeaders }
  );

  assert.equal(statusFilterResponse.status, 200);

  const statusFilterData = await statusFilterResponse.json();

  assert.equal(statusFilterData.data.length, 2);

  assert.ok(
    statusFilterData.data.every(
      (incident) => incident.status === "open"
    )
  );

  // 12. Filtrar incidentes por prioridad.
  const priorityFilterResponse = await fetch(
    `${baseUrl}/incidents?priority=high`,
    { headers: authHeaders }
  );

  assert.equal(priorityFilterResponse.status, 200);

  const priorityFilterData = await priorityFilterResponse.json();

  assert.equal(priorityFilterData.data.length, 1);
  assert.equal(priorityFilterData.data[0].priority, "high");

  // 13. Buscar incidentes por título o descripción.
  const searchResponse = await fetch(
    `${baseUrl}/incidents?search=automated`,
    { headers: authHeaders }
  );

  assert.equal(searchResponse.status, 200);

  const searchData = await searchResponse.json();

  assert.equal(searchData.data.length, 1);
  assert.equal(searchData.data[0].id, createdIncidentId);

  // 14. Combinar filtros.
  const combinedFiltersResponse = await fetch(
    `${baseUrl}/incidents?status=open&priority=high&search=automated`,
    { headers: authHeaders }
  );

  assert.equal(combinedFiltersResponse.status, 200);

  const combinedFiltersData = await combinedFiltersResponse.json();

  assert.equal(combinedFiltersData.data.length, 1);
  assert.equal(combinedFiltersData.data[0].id, createdIncidentId);

  // 15. Los filtros no permiten consultar incidentes de otro usuario.
  const isolationResponse = await fetch(
    `${baseUrl}/incidents?search=automated&priority=high`,
    { headers: secondUserHeaders }
  );

  assert.equal(isolationResponse.status, 200);

  const isolationData = await isolationResponse.json();

  assert.equal(isolationData.data.length, 0);
  assert.equal(isolationData.pagination.totalItems, 0);

  // 16. Rechazar parámetros de paginación inválidos.
  const invalidPageResponse = await fetch(
    `${baseUrl}/incidents?page=0`,
    { headers: authHeaders }
  );

  assert.equal(invalidPageResponse.status, 400);

  const invalidLimitResponse = await fetch(
    `${baseUrl}/incidents?limit=101`,
    { headers: authHeaders }
  );

  assert.equal(invalidLimitResponse.status, 400);

  const decimalPageResponse = await fetch(
    `${baseUrl}/incidents?page=1.5`,
    { headers: authHeaders }
  );

  assert.equal(decimalPageResponse.status, 400);

  const scientificLimitResponse = await fetch(
    `${baseUrl}/incidents?limit=1e2`,
    { headers: authHeaders }
  );

  assert.equal(scientificLimitResponse.status, 400);

  // 17. Rechazar filtros inválidos.
  const invalidStatusFilterResponse = await fetch(
    `${baseUrl}/incidents?status=invalid`,
    { headers: authHeaders }
  );

  assert.equal(invalidStatusFilterResponse.status, 400);

  const invalidPriorityFilterResponse = await fetch(
    `${baseUrl}/incidents?priority=urgent`,
    { headers: authHeaders }
  );

  assert.equal(invalidPriorityFilterResponse.status, 400);

  // 18. El usuario normal NO puede cambiar el estado.
  const forbiddenStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({
        status: "in_progress"
      })
    }
  );

  assert.equal(forbiddenStatusResponse.status, 403);

  // 19. El usuario normal NO puede cambiar la prioridad.
  const forbiddenPriorityResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/priority`,
    {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({
        priority: "critical"
      })
    }
  );

  assert.equal(forbiddenPriorityResponse.status, 403);

  // 20. El administrador puede cambiar el estado.
  const updateStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        status: "in_progress"
      })
    }
  );

  assert.equal(updateStatusResponse.status, 200);

  const updatedStatusData = await updateStatusResponse.json();

  assert.equal(updatedStatusData.data.status, "in_progress");

  // Verificar que el cambio del administrador quedó registrado.
  const adminHistoryResult = await pool.query(
    `
      SELECT incident_id, changed_by, old_status, new_status
      FROM incident_history
      WHERE incident_id = $1
      ORDER BY changed_at ASC, id ASC;
    `,
    [createdIncidentId]
  );

  assert.equal(adminHistoryResult.rowCount, 1);

  const adminHistory = adminHistoryResult.rows[0];

  assert.equal(String(adminHistory.incident_id), String(createdIncidentId));
  assert.equal(String(adminHistory.changed_by), String(adminId));
  assert.equal(adminHistory.old_status, "open");
  assert.equal(adminHistory.new_status, "in_progress");

  // 21. El administrador puede cambiar la prioridad.
  const updatePriorityResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/priority`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        priority: "critical"
      })
    }
  );

  assert.equal(updatePriorityResponse.status, 200);

  const updatedPriorityData = await updatePriorityResponse.json();

  assert.equal(updatedPriorityData.data.priority, "critical");

  // 22. No se permite un estado inválido.
  const invalidStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        status: "pending"
      })
    }
  );

  assert.equal(invalidStatusResponse.status, 400);

  // 23. No se permite una prioridad inválida.
  const invalidPriorityResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/priority`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        priority: "urgent"
      })
    }
  );

  assert.equal(invalidPriorityResponse.status, 400);

  // 24. No se puede actualizar un incidente inexistente.
  const missingUpdateResponse = await fetch(
    `${baseUrl}/incidents/999999999/status`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        status: "resolved"
      })
    }
  );

  assert.equal(missingUpdateResponse.status, 404);

  // 25. Un usuario normal no puede asignar técnicos.
  const forbiddenAssignResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({
        technicianId
      })
    }
  );

  assert.equal(forbiddenAssignResponse.status, 403);

  // 26. El administrador debe enviar technicianId.
  const missingTechnicianResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({})
    }
  );

  assert.equal(missingTechnicianResponse.status, 400);

  // 27. No se permite un ID de incidente inválido.
  const invalidAssignIdResponse = await fetch(
    `${baseUrl}/incidents/abc/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        technicianId
      })
    }
  );

  assert.equal(invalidAssignIdResponse.status, 400);

  // 28. No se puede asignar un usuario normal como técnico.
  const regularUserAssignResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        technicianId: secondUserId
      })
    }
  );

  assert.equal(regularUserAssignResponse.status, 400);

  // 29. No se puede asignar un técnico inexistente.
  const missingTechnicianIdResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        technicianId: "999999999"
      })
    }
  );

  assert.equal(missingTechnicianIdResponse.status, 404);

  // 30. No se puede asignar un técnico a un incidente inexistente.
  const missingIncidentAssignResponse = await fetch(
    `${baseUrl}/incidents/999999999/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        technicianId
      })
    }
  );

  assert.equal(missingIncidentAssignResponse.status, 404);

  // 31. El administrador puede asignar un técnico válido.
  const assignResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        technicianId
      })
    }
  );

  assert.equal(assignResponse.status, 200);

  const assignedData = await assignResponse.json();

  assert.equal(
    assignedData.data.assigned_to,
    technicianId
  );

  assert.equal(
    assignedData.message,
    "Technician assigned successfully"
  );

  // 32. Un usuario normal no puede consultar incidentes asignados.
  const userAssignedResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: authHeaders }
  );

  assert.equal(userAssignedResponse.status, 403);

  // 33. Un administrador tampoco utiliza el endpoint de técnicos.
  const adminAssignedResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: adminHeaders }
  );

  assert.equal(adminAssignedResponse.status, 403);

  // 34. El técnico puede consultar sus incidentes asignados.
  const technicianAssignedResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: technicianHeaders }
  );

  assert.equal(technicianAssignedResponse.status, 200);

  const technicianAssignedData = await technicianAssignedResponse.json();

  assert.equal(technicianAssignedData.total, 1);

  assert.ok(
    technicianAssignedData.data.some(
      (incident) => incident.id === createdIncidentId
    )
  );

  // 35. Un segundo técnico no ve incidentes asignados al primero.
  const secondTechnicianResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: secondTechnicianHeaders }
  );

  assert.equal(secondTechnicianResponse.status, 200);

  const secondTechnicianData = await secondTechnicianResponse.json();

  assert.equal(secondTechnicianData.total, 0);
  assert.deepEqual(secondTechnicianData.data, []);

  // 36. Manipular un parámetro de URL no permite consultar
  // incidentes asignados a otro técnico.
  const manipulatedResponse = await fetch(
    `${baseUrl}/incidents/assigned?technicianId=${secondTechnicianId}`,
    { headers: technicianHeaders }
  );

  assert.equal(manipulatedResponse.status, 200);

  const manipulatedData = await manipulatedResponse.json();

  assert.equal(manipulatedData.total, 1);

  assert.ok(
    manipulatedData.data.some(
      (incident) => incident.id === createdIncidentId
    )
  );

  // 37. El técnico puede actualizar el estado de su incidente asignado.
  const technicianUpdateResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: {
        ...technicianHeaders,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status: "resolved"
      })
    }
  );

  assert.equal(technicianUpdateResponse.status, 200);

  const technicianUpdateData = await technicianUpdateResponse.json();

  assert.equal(technicianUpdateData.data.status, "resolved");
  assert.equal(technicianUpdateData.data.assigned_to, technicianId);

  // Verificar que el cambio del técnico quedó registrado.
  const technicianHistoryResult = await pool.query(
    `
      SELECT changed_by, old_status, new_status
      FROM incident_history
      WHERE incident_id = $1
      ORDER BY changed_at ASC, id ASC;
    `,
    [createdIncidentId]
  );

  assert.equal(technicianHistoryResult.rowCount, 2);

  const technicianHistory = technicianHistoryResult.rows[1];

  assert.equal(String(technicianHistory.changed_by), String(technicianId));
  assert.equal(technicianHistory.old_status, "in_progress");
  assert.equal(technicianHistory.new_status, "resolved");

  // 38. Un segundo técnico no puede modificar el incidente ajeno.
  // Aunque intente enviar el ID del técnico propietario, no debe funcionar.
  const secondTechnicianUpdateResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: {
        ...secondTechnicianHeaders,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status: "closed",
        technicianId
      })
    }
  );

  assert.equal(secondTechnicianUpdateResponse.status, 404);

  // Un técnico no asignado no debe generar registros de auditoría.
  const unauthorizedHistoryResult = await pool.query(
    `
      SELECT COUNT(*)::int AS total
      FROM incident_history
      WHERE incident_id = $1;
    `,
    [createdIncidentId]
  );

  assert.equal(Number(unauthorizedHistoryResult.rows[0].total), 2);

  // 39. El técnico no puede enviar un estado inválido.
  const technicianInvalidStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: {
        ...technicianHeaders,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status: "pending"
      })
    }
  );

  assert.equal(technicianInvalidStatusResponse.status, 400);

  // 40. El técnico recibe 404 si el incidente no existe.
  const technicianMissingIncidentResponse = await fetch(
    `${baseUrl}/incidents/999999999/status`,
    {
      method: "PATCH",
      headers: {
        ...technicianHeaders,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status: "resolved"
      })
    }
  );

  assert.equal(technicianMissingIncidentResponse.status, 404);

  // 41. El administrador sigue pudiendo actualizar cualquier incidente.
  const adminUpdateAfterAssignmentResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        status: "closed"
      })
    }
  );

  assert.equal(adminUpdateAfterAssignmentResponse.status, 200);

  const adminUpdateAfterAssignmentData =
    await adminUpdateAfterAssignmentResponse.json();

  assert.equal(adminUpdateAfterAssignmentData.data.status, "closed");

  // Verificar el último cambio realizado por el administrador.
  const finalHistoryResult = await pool.query(
    `
      SELECT changed_by, old_status, new_status
      FROM incident_history
      WHERE incident_id = $1
      ORDER BY changed_at ASC, id ASC;
    `,
    [createdIncidentId]
  );

  assert.equal(finalHistoryResult.rowCount, 3);

  const finalHistory = finalHistoryResult.rows[2];

  assert.equal(String(finalHistory.changed_by), String(adminId));
  assert.equal(finalHistory.old_status, "resolved");
  assert.equal(finalHistory.new_status, "closed");

  // Repetir el mismo estado no debe crear otra entrada de auditoría.
  const repeatedStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ status: "closed" })
    }
  );

  assert.equal(repeatedStatusResponse.status, 200);

  const repeatedHistoryResult = await pool.query(
    `
      SELECT COUNT(*)::int AS total
      FROM incident_history
      WHERE incident_id = $1;
    `,
    [createdIncidentId]
  );

  assert.equal(Number(repeatedHistoryResult.rows[0].total), 3);

  // 42. El administrador puede consultar el historial.
  const adminHistoryResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/history`,
    { headers: adminHeaders }
  );

  assert.equal(adminHistoryResponse.status, 200);

  const adminHistoryData = await adminHistoryResponse.json();

  assert.equal(adminHistoryData.success, true);
  assert.equal(adminHistoryData.total, 3);
  assert.equal(adminHistoryData.data.length, 3);

  // 43. El creador puede consultar el historial.
  const userHistoryResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/history`,
    { headers: authHeaders }
  );

  assert.equal(userHistoryResponse.status, 200);

  const userHistoryData = await userHistoryResponse.json();

  assert.equal(userHistoryData.total, 3);

  // 44. El técnico asignado puede consultar el historial.
  const technicianHistoryResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/history`,
    { headers: technicianHeaders }
  );

  assert.equal(technicianHistoryResponse.status, 200);

  const technicianHistoryData = await technicianHistoryResponse.json();

  assert.equal(technicianHistoryData.total, 3);

  // 45. Un usuario ajeno no puede consultar el historial.
  const unauthorizedHistoryResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/history`,
    { headers: secondUserHeaders }
  );

  assert.equal(unauthorizedHistoryResponse.status, 404);

  // 46. Un técnico no asignado tampoco puede consultar el historial.
  const unauthorizedTechnicianHistoryResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/history`,
    { headers: secondTechnicianHeaders }
  );

  assert.equal(unauthorizedTechnicianHistoryResponse.status, 404);

  // 47. Un incidente inexistente debe devolver 404 al consultar su historial.
  const nonexistentHistoryResponse = await fetch(
    `${baseUrl}/incidents/999999999/history`,
    { headers: adminHeaders }
  );

  assert.equal(nonexistentHistoryResponse.status, 404);

  // 48. Un incidente sin cambios de estado debe devolver un historial vacío.
  const noHistoryIncidentResponse = await fetch(`${baseUrl}/incidents`, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      title: "Incident without history",
      description: "Testing an incident without status changes",
      priority: "low"
    })
  });

  assert.equal(noHistoryIncidentResponse.status, 201);

  const noHistoryIncidentData = await noHistoryIncidentResponse.json();
  const noHistoryIncidentId = noHistoryIncidentData.data.id;

  const emptyHistoryResponse = await fetch(
    `${baseUrl}/incidents/${noHistoryIncidentId}/history`,
    { headers: authHeaders }
  );

  assert.equal(emptyHistoryResponse.status, 200);

  const emptyHistoryData = await emptyHistoryResponse.json();

  assert.equal(emptyHistoryData.success, true);
  assert.equal(emptyHistoryData.total, 0);
  assert.deepEqual(emptyHistoryData.data, []);

  // Limpiamos el incidente de prueba.
  await pool.query(
    "DELETE FROM incidents WHERE id = $1",
    [noHistoryIncidentId]
  );

  // 49. Verificar un ID inexistente.
  const missingResponse = await fetch(
    `${baseUrl}/incidents/999999999`,
    { headers: authHeaders }
  );

  assert.equal(missingResponse.status, 404);

  // 50. Verificar un ID inválido.
  const invalidIdResponse = await fetch(
    `${baseUrl}/incidents/abc`,
    { headers: authHeaders }
  );

  assert.equal(invalidIdResponse.status, 400);
});