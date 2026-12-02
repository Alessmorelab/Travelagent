from fastapi.testclient import TestClient

from backend.app.main import app


def test_public_connection_probe_exposes_only_service_and_version():
    response = TestClient(app).get('/api/v1/health')
    assert response.status_code == 200
    assert response.json() == {'service': 'roam-travel', 'api_version': 1}
