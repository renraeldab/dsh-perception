/** Host-admission checks shared by the panel routes. */

/**
 * Apply the Host's Connection checks to one panel request.
 *
 * These routes have no authentication of their own, so a missing service, a
 * throwing check, or an answer this build cannot read refuses the request.
 *
 * @param {unknown} connection - the Host's Connection service
 * @param {{ headers: unknown }} request - a Fetch Request or node:http request
 * @param {(error: unknown) => void} [onError] - called when the check throws
 * @returns {401 | 403 | undefined} rejection status, or undefined when admitted
 */
export function trustRejection(connection, request, onError) {
  if (connection === undefined || connection === null) return 403
  try {
    const status = connection.requestRejection(request)
    if (status === undefined) return undefined
    return status === 401 || status === 403 ? status : 403
  } catch (error) {
    if (onError !== undefined) onError(error)
    return 403
  }
}
