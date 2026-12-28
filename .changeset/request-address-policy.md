---
"fiestaboard": patch
---

The API now checks the hostname and browser origin of every request. By default it only logs requests from undeclared addresses, at most once an hour each, with the setting that would allow them; boards reached by a machine name such as `raspberrypi.local` will see these warnings until that name is added to `FIESTABOARD_ALLOWED_HOSTS`. Set `FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce` to refuse such requests.
