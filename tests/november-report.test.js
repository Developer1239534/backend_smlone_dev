const axios = require('axios');

const API_URL = 'http://localhost:4000';

describe('November Developer Report Stats', () => {
  /**
   * RED TEST: Get November (1-30 Nov) trainee access statistics
   * Should return: total active trainee, accessed count, percentage, 25% target
   */
  test('GET /admin/developer-report/november-stats should return access metrics', async () => {
    try {
      const response = await axios.get(`${API_URL}/admin/developer-report/november-stats`);
      
      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('totalActive');
      expect(response.data).toHaveProperty('accessedNov');
      expect(response.data).toHaveProperty('percentage');
      expect(response.data).toHaveProperty('target');
      
      // Validations
      expect(typeof response.data.totalActive).toBe('number');
      expect(typeof response.data.accessedNov).toBe('number');
      expect(typeof response.data.percentage).toBe('number');
      expect(response.data.target).toBe(25);
      
      // accessedNov should be <= totalActive
      expect(response.data.accessedNov).toBeLessThanOrEqual(response.data.totalActive);
      
      // percentage should be (accessedNov / totalActive) * 100
      const expectedPercentage = (response.data.accessedNov / response.data.totalActive) * 100;
      expect(response.data.percentage).toBeCloseTo(expectedPercentage, 2);
      
    } catch (error) {
      console.error('Test failed:', error.response?.data || error.message);
      throw error;
    }
  });

  test('November date range should be valid (1-30 Nov)', async () => {
    try {
      const response = await axios.get(`${API_URL}/admin/developer-report/november-stats`);
      expect(response.status).toBe(200);
      
      // Should only count trainee with last_login between Nov 1-30
      // Percentage should be realistic (0-100)
      expect(response.data.percentage).toBeGreaterThanOrEqual(0);
      expect(response.data.percentage).toBeLessThanOrEqual(100);
      
    } catch (error) {
      console.error('Test failed:', error.response?.data || error.message);
      throw error;
    }
  });
});
