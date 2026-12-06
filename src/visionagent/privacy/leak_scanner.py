"""Re-export of the independent boundary leak scanner for compatibility."""

from visionagent.boundary.sanitizer import IndependentLeakScanner, LeakFinding, LeakScanResult

__all__ = ["IndependentLeakScanner", "LeakFinding", "LeakScanResult"]
