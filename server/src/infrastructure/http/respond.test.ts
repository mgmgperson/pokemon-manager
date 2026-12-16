import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { z } from 'zod';
import { CityLocationError } from '../../modules/geography/cities/city-location.service';
import { errorResponse } from './respond';
import { RequestError } from './request-error';

describe('error status codes', () => {
  it('reports invalid input as 400', () => {
    const invalid = z.object({ name: z.string() }).safeParse({ name: 1 });
    assert.ok(!invalid.success);
    assert.equal(errorResponse(invalid.error).status, 400);
  });

  it('keeps the status of an expected request failure', () => {
    assert.deepEqual(errorResponse(new RequestError(409, 'Busy')), { status: 409, message: 'Busy' });
    assert.equal(errorResponse(new CityLocationError(404, 'City not found')).status, 404);
  });

  it('reports anything else as a 500 server failure', () => {
    assert.deepEqual(errorResponse(new Error('SQLITE_ERROR: no such table')), {
      status: 500,
      message: 'SQLITE_ERROR: no such table',
    });
    assert.equal(errorResponse('not an error').status, 500);
  });
});
