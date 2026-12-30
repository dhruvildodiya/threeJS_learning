import { useEffect } from "react";
import { gyroSensor } from "../../player/gyroSensor";

/**
 * Runs the motion sensor only while the setting is on. iPhones forget their
 * permission between visits and only ask after a tap, so the next tap tries.
 */
export function useGyro(isOn: boolean): void {
  useEffect(() => {
    if (!isOn) {
      return;
    }
    let isActive = true;
    const tryStart = () => {
      void gyroSensor.start().then((status) => {
        if (isActive && status === "ready") {
          document.removeEventListener("click", tryStart);
        }
      });
    };
    document.addEventListener("click", tryStart);
    tryStart();
    return () => {
      isActive = false;
      document.removeEventListener("click", tryStart);
      gyroSensor.stop();
    };
  }, [isOn]);
}
