"""Report Unix milliseconds for the first impact observed during macimu replay."""

import math
import sys
import time

try:
    from macimu import IMU
except ImportError:
    sys.exit("macimu를 불러올 수 없습니다. 가상 환경에서 pip install -r requirements.txt를 실행하세요.")


def wait_for_impact(path):
    # The first sample is the stationary reference, including gravity.
    baseline = None
    deadline = time.monotonic() + 5.0
    with IMU.from_recording(path) as imu:
        while time.monotonic() < deadline:
            for sample in imu.read_accel_timed():
                acceleration = (sample.x, sample.y, sample.z)
                if baseline is None:
                    baseline = acceleration
                elif math.dist(acceleration, baseline) >= 0.5:
                    return time.time_ns() // 1_000_000
            time.sleep(0.01)
    sys.exit("가속도 기록에서 충격을 감지하지 못했습니다.")


if __name__ == "__main__":
    print(wait_for_impact(sys.argv[1]))
