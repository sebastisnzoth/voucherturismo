"use strict";

/**
 * Entrypoint serverless de Vercel.
 * Exposa la app Express como función serverless. En Vercel, `require.main`
 * no es este módulo, por lo que server.js no llama a app.listen y solo se
 * exporta la app (compatible con serverless).
 */
module.exports = require("../server");
