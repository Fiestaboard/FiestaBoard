---
"fiestaboard": patch
---

The Docker image now installs its Python packages from a hashed lock (`requirements.txt`, compiled from `requirements.in`), so every build of a release gets exactly the same package versions. The published API reference also lists enum values in a stable order.
