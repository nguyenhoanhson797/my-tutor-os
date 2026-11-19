"""MyTutorOS."""

import os as _os

# Deployments created before the DeepTutor -> MyTutorOS rename still export
# DEEPTUTOR_* variables. Mirror them under the new names so those environments
# keep working; an explicit MYTUTOROS_* value always wins.
for _name, _value in list(_os.environ.items()):
    if _name.startswith("DEEPTUTOR_"):
        _os.environ.setdefault("MYTUTOROS_" + _name[len("DEEPTUTOR_") :], _value)
