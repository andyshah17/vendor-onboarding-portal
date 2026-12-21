# Backend

FastAPI application (framework pending mentor confirmation). Code goes here.

## Validation

`app/validation.py` sanitizes and validates vendor input. It is plain
Python (no framework), so the API and a future CSV import can share it.

```python
from app.validation import validate_vendor
clean, errors = validate_vendor(data)   # errors = {"field": "message"}
```

## Running the tests

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
python -m pytest -v
```
