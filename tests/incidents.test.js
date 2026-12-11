
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";

let server;
let baseUrl;
let userId;
let authToken;
let secondUserId;
let secondAuthToken;
let adminToken;
let technicianId;
let createdIncidentId;
let secondTechnicianId;
let technicianToken;
let secondTechnicianToken;

before(async () => {
  // 1. Buscamos el primer usuario normal.
  const result = await pool.query(
    "SELECT id, role FROM users WHERE role = 'user' ORDER BY id LIMIT 1"
  );

  assert.ok(
    result.rows.length > 0,
    "There must be at least one regular user"
  );

  userId = result.rows[0].id;

  // Generamos el JWT del primer usuario.
  authToken = jwt.sign(
    {
      sub: String(userId),
      role: result.rows[0].role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m" }
  );

  // 2. Buscamos un segundo usuario normal.
  const secondUser = await pool.query(
    "SELECT id, role FROM users WHERE role = 'user' AND id != $1 ORDER BY id LIMIT 1",
    [userId]
  );

  assert.ok(
    secondUser.rows.length > 0,
    "There must be at least two regular users"
  );

  secondUserId = secondUser.rows[0].id;

  // Generamos el JWT del segundo usuario.
  secondAuthToken = jwt.sign(
    {
      sub: String(secondUserId),
      role: secondUser.rows[0].role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m" }
  );

  // 3. Buscamos un administrador.
  const adminResult = await pool.query(
    "SELECT id, role FROM users WHERE role = 'admin' ORDER BY id LIMIT 1"
  );

  assert.ok(
    adminResult.rows.length > 0,
    "There must be at least one administrator"
  );

  // Generamos el JWT del administrador.
  adminToken = jwt.sign(
    {
      sub: String(adminResult.rows[0].id),
      role: adminResult.rows[0].role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m" }
  );

  // 4. Creamos un técnico temporal para las pruebas.
  const uniqueSuffix = Date.now();

  const technicianResult = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, 'technician')
      RETURNING id;
    `,
    [
      "Integration Test Technician",
      `technician-${uniqueSuffix}@devdesk.local`,
      "integration-test-hash"
    ]
  );

  technicianId = technicianResult.rows[0].id;

  // Generamos el JWT del primer técnico.
  technicianToken = jwt.sign(
    {
      sub: String(technicianId),
      role: "technician"
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m" }
  );

  // Creamos un segundo técnico para comprobar el aislamiento.
  const secondTechnicianResult = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, 'technician')
      RETURNING id;
    `,
    [
      "Second Integration Test Technician",
      `technician-second-${uniqueSuffix}@devdesk.local`,
      "integration-test-hash"
    ]
  );

  secondTechnicianId = secondTechnicianResult.rows[0].id;

  secondTechnicianToken = jwt.sign(
    {
      sub: String(secondTechnicianId),
      role: "technician"
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m" }
  );

  // 4. Iniciamos Express en un puerto disponible.
  server = app.listen(0);

  await new Promise((resolve) => {
    server.once("listening", resolve);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  // Eliminamos el incidente creado durante el test.
  if (createdIncidentId) {
    await pool.query(
      "DELETE FROM incidents WHERE id = $1",
      [createdIncidentId]
    );
  }

  // Eliminamos el técnico temporal.
  if (technicianId) {
    await pool.query(
      "DELETE FROM users WHERE id = $1",
      [technicianId]
    );
  }
 
  if (secondTechnicianId) {
    await pool.query(
      "DELETE FROM users WHERE id = $1",
      [secondTechnicianId]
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

  const technicianHeaders = {
    Authorization: `Bearer ${technicianToken}`
  };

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


  // 8. El usuario normal NO puede cambiar el estado.
  const forbiddenStatusResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/status`,
    {
      method: "PATCH",
      headers: {
        ...authHeaders
      },
      body: JSON.stringify({
        status: "in_progress"
      })
    }
  );

  assert.equal(forbiddenStatusResponse.status, 403);

  // 9. El usuario normal NO puede cambiar la prioridad.
  const forbiddenPriorityResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/priority`,
    {
      method: "PATCH",
      headers: {
        ...authHeaders
      },
      body: JSON.stringify({
        priority: "critical"
      })
    }
  );

  assert.equal(forbiddenPriorityResponse.status, 403);

  // 10. El administrador puede cambiar el estado.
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

  // 11. El administrador puede cambiar la prioridad.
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

  // 12. No se permite un estado inválido.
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

  // 13. No se permite una prioridad inválida.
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

  // 14. No se puede actualizar un incidente inexistente.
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


  // 15. Un usuario normal no puede asignar técnicos.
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

  // 16. El administrador debe enviar technicianId.
  const missingTechnicianResponse = await fetch(
    `${baseUrl}/incidents/${createdIncidentId}/assign`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({})
    }
  );

  assert.equal(missingTechnicianResponse.status, 400);

  // 17. No se permite un ID de incidente inválido.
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

  // 18. No se puede asignar un usuario normal como técnico.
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

  // 19. No se puede asignar un técnico inexistente.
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

  // 20. No se puede asignar un técnico a un incidente inexistente.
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

  // 21. El administrador puede asignar un técnico válido.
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


  // 22. Un usuario normal no puede consultar incidentes asignados.
  const userAssignedResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: authHeaders }
  );

  assert.equal(userAssignedResponse.status, 403);

  // 23. Un administrador tampoco utiliza el endpoint de técnicos.
  const adminAssignedResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: adminHeaders }
  );

  assert.equal(adminAssignedResponse.status, 403);

  // 24. El técnico puede consultar sus incidentes asignados.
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

  // 25. Un segundo técnico no ve incidentes asignados al primero.
  const secondTechnicianResponse = await fetch(
    `${baseUrl}/incidents/assigned`,
    { headers: secondTechnicianHeaders }
  );

  assert.equal(secondTechnicianResponse.status, 200);

  const secondTechnicianData = await secondTechnicianResponse.json();

  assert.equal(secondTechnicianData.total, 0);
  assert.deepEqual(secondTechnicianData.data, []);

  // 26. Manipular un parámetro de URL no permite consultar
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

    // 27. El técnico puede actualizar el estado de su incidente asignado.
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

  // 28. Un segundo técnico no puede modificar el incidente ajeno.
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

  // 29. El técnico no puede enviar un estado inválido.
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

  // 30. El técnico recibe 404 si el incidente no existe.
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

  // 31. El administrador sigue pudiendo actualizar cualquier incidente.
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

  // 8. Verificar un ID inexistente.
  const missingResponse = await fetch(
    `${baseUrl}/incidents/999999999`,
    { headers: authHeaders }
  );

  assert.equal(missingResponse.status, 404);

  // 9. Verificar un ID inválido.
  const invalidIdResponse = await fetch(
    `${baseUrl}/incidents/abc`,
    { headers: authHeaders }
  );

  assert.equal(invalidIdResponse.status, 400);
});
