/*
==========================================================
 PitSimulator — ValidationEngine.js
 Validación de circuitos y conexiones
==========================================================
*/

class ValidationEngine {

    constructor(simulator) {

        this.simulator = simulator;

    }

    //------------------------------------------------------
    // Validar que todas las conexiones sean válidas
    //------------------------------------------------------

    // Cada error/warning es { message, componentIds } -- componentIds
    // (puede ser []) es lo que ValidationPanel.js usa para resaltar/
    // ubicar el componente señalado al hacer clic en el hallazgo (ver
    // Renderer.locateComponent()). message es el texto de siempre, por
    // compatibilidad con getReport() de más abajo.
    validateCircuit() {

        const errors = [];
        const warnings = [];

        // 1. Verificar que todos los cables conecten pines válidos
        for (const wire of this.simulator.wireManager.wires) {

            const fromComp = this.simulator.componentManager.get(wire.from.componentId);
            const toComp = this.simulator.componentManager.get(wire.to.componentId);

            if (!fromComp) {
                errors.push({ message: `Cable conecta componente inexistente: ${wire.from.componentId}`, componentIds: [] });
                continue;
            }

            if (!toComp) {
                errors.push({ message: `Cable conecta componente inexistente: ${wire.to.componentId}`, componentIds: [] });
                continue;
            }

            if (!fromComp.getPin(wire.from.pinId)) {
                errors.push({ message: `Pin inexistente en ${fromComp.name}: ${wire.from.pinId}`, componentIds: [fromComp.id] });
            }

            if (!toComp.getPin(wire.to.pinId)) {
                errors.push({ message: `Pin inexistente en ${toComp.name}: ${wire.to.pinId}`, componentIds: [toComp.id] });
            }

        }

        // 1b. GND cableado directo a un pin de alimentación (o viceversa)
        // -- a diferencia del chequeo de VOLTAJE de más abajo (que solo
        // compara pin-de-poder contra pin-de-poder y es una advertencia
        // "puede estar mal"), esto es un ERROR: nunca es correcto atar
        // tierra a un riel de alimentación. Encontrado en la práctica:
        // un cable de GND terminó en el pin "5v_2" del ESP32 por
        // confusión visual (dos ESP32 superpuestos en la misma
        // posición, ver el chequeo 6 más abajo) y el sensor nunca se
        // detectaba como alimentado, sin ningún aviso que lo señalara.
        for (const wire of this.simulator.wireManager.wires) {
            const found = this._groundPowerMismatch(wire);
            if (found) errors.push(found);
        }

        // 2. Verificar que hay al menos un componente
        if (this.simulator.componentManager.getAll().length === 0) {
            warnings.push({ message: "No hay componentes en el circuito", componentIds: [] });
        }

        // 3. Verificar que hay al menos un cable (si hay más de 1 componente)
        if (this.simulator.componentManager.getAll().length > 1 && this.simulator.wireManager.wires.length === 0) {
            warnings.push({ message: "Hay múltiples componentes pero ningún cable los conecta", componentIds: [] });
        }

        // 4. Advertencias sobre componentes no conectados
        const connectedComponents = new Set();
        for (const wire of this.simulator.wireManager.wires) {
            connectedComponents.add(wire.from.componentId);
            connectedComponents.add(wire.to.componentId);
        }

        for (const comp of this.simulator.componentManager.getAll()) {
            // BUG REAL encontrado al agregar la placa esp32_s3: esto
            // comparaba contra "esp32_wroom" exacto -- con un ESP32-S3
            // (o cualquier otro ESP32 futuro) en el lienzo, SIEMPRE
            // salía "no está conectado a nada" aunque tuviera medio
            // circuito cableado encima, porque el propio ESP32 nunca
            // aparece como "from"/"to" de ningún cable (son los OTROS
            // componentes los que se conectan A él). Mismo criterio de
            // prefijo que usa el resto del simulador (WasmBridge,
            // EspNowBus, ComponentManager.getEsp32DisplayLabel) para
            // reconocer cualquier placa ESP32, no solo la WROOM.
            if (comp.type.startsWith("esp32")) continue; // ESP32 es central
            if (!connectedComponents.has(comp.id) && this.simulator.componentManager.getAll().length > 1) {
                warnings.push({ message: `${comp.name || comp.type} no está conectado a nada`, componentIds: [comp.id] });
            }
        }

        // 4b. Componente de 2 terminales con SOLO UNO cableado --
        // reportado en vivo: un motor con un solo terminal conectado
        // al L298N pasaba el chequeo 4 de arriba (que solo pregunta
        // "¿tiene ALGÚN cable?", no "¿tiene TODOS los que necesita?")
        // sin ningún aviso, aunque el circuito esté abierto y el motor
        // nunca vaya a girar. Acotado a propósito a componentes de
        // EXACTAMENTE 2 pines (motor, resistencia, switch, LED,
        // batería, bombillo, clavija_127v, confirmado barriendo todo
        // components/*/*.json) -- con 2 pines nada más, SIEMPRE hacen
        // falta los dos para que el componente haga algo; no se
        // generaliza a 3+ pines porque ahí sí hay casos legítimos de
        // pines opcionales (ej. LCD en modo 4 bits deja D0-D3 sin
        // conectar, MPU6050 no necesita XDA/XCL/AD0/INT) que esto
        // generaría como falsos positivos.
        const pinWired = new Set();
        for (const wire of this.simulator.wireManager.wires) {
            pinWired.add(`${wire.from.componentId}:${wire.from.pinId}`);
            pinWired.add(`${wire.to.componentId}:${wire.to.pinId}`);
        }
        for (const comp of this.simulator.componentManager.getAll()) {
            const pins = comp.pins || [];
            if (pins.length !== 2) continue;
            const wiredCount = pins.filter((p) => pinWired.has(`${comp.id}:${p.id}`)).length;
            if (wiredCount === 1) {
                const loosePin = pins.find((p) => !pinWired.has(`${comp.id}:${p.id}`));
                warnings.push({
                    message: `${comp.name || comp.type} tiene un solo terminal conectado -- falta cablear "${loosePin.name || loosePin.id}" para que el circuito cierre`,
                    componentIds: [comp.id],
                });
            }
        }

        // 5. Advertencias de VOLTAJE (NO bloqueantes): un componente
        // puede estar cableado a un pin de alimentación real, pero
        // a un voltaje distinto del que declara necesitar (ej. un
        // sensor de 3.3V conectado al pin de 5V del ESP32). Esto
        // nunca invalida el circuito -- solo avisa, la simulación
        // sigue funcionando igual (ver SignalEngine.getVoltageWarnings).
        if (this.simulator.signalEngine?.getVoltageWarnings) {
            // Un mismo cable en conflicto se detecta DOS VECES (una vez
            // por cada componente que lo tiene) -- de-duplicar por
            // pairKey para no mostrar el mismo aviso dos veces, una por
            // cada lado (reportado en vivo con el Anillo de NeoPixel:
            // aparecía "ESP32 (3V3): conectado a 5V..." Y "Anillo (VCC):
            // conectado a 3.3V..." para el MISMO cable).
            const seenVoltagePairs = new Set();
            for (const comp of this.simulator.componentManager.getAll()) {
                this.simulator.signalEngine.getVoltageWarnings(comp).forEach(({ message, pairKey }) => {
                    if (seenVoltagePairs.has(pairKey)) return;
                    seenVoltagePairs.add(pairKey);
                    warnings.push({ message, componentIds: [comp.id] });
                });
            }
        }

        // 6. Componentes del mismo tipo superpuestos en la posición
        // EXACTA (mismo x,y) -- no es un error (a veces es intencional,
        // ej. apilar dos LEDs para un efecto visual), pero es la causa
        // de fondo más probable de un cableado accidental al pin
        // equivocado (dos componentes idénticos en el mismo lugar hacen
        // muy fácil arrastrar un cable al que NO querías, ver el
        // chequeo 1b de arriba -- así se originó ese bug con dos ESP32
        // superpuestos).
        const byPosition = new Map();
        for (const comp of this.simulator.componentManager.getAll()) {
            const key = `${comp.type}:${comp.x}:${comp.y}`;
            if (!byPosition.has(key)) byPosition.set(key, []);
            byPosition.get(key).push(comp);
        }
        for (const group of byPosition.values()) {
            if (group.length > 1) {
                const name = group[0].name || group[0].type;
                warnings.push({
                    message: `Hay ${group.length} componentes "${name}" superpuestos en la misma posición -- si no es intencional, revisá que no sea un duplicado accidental (fácil de cablear al equivocado)`,
                    componentIds: group.map((c) => c.id),
                });
            }
        }

        return { valid: errors.length === 0, errors, warnings };

    }

    //------------------------------------------------------
    // GND <-> pin de alimentación en el MISMO cable -- reutilizado
    // tanto por validateCircuit() (revisión completa bajo demanda)
    // como por WireManager.addWire() (aviso inmediato al trazar un
    // cable nuevo, ver ese archivo).
    //------------------------------------------------------

    _groundPowerMismatch(wire) {

        const fromComp = this.simulator.componentManager.get(wire.from.componentId);
        const toComp = this.simulator.componentManager.get(wire.to.componentId);
        if (!fromComp || !toComp) return null;

        const pinFrom = fromComp.getPin(wire.from.pinId);
        const pinTo = toComp.getPin(wire.to.pinId);
        if (!pinFrom || !pinTo) return null;

        const isGround = (p) => p.type === "ground" || p.signal === "ground";
        const isPower = (p) => p.type === "power" || p.signal === "power";

        const groundSide = isGround(pinFrom) ? { comp: fromComp, pin: pinFrom } : isGround(pinTo) ? { comp: toComp, pin: pinTo } : null;
        const powerSide = isPower(pinFrom) ? { comp: fromComp, pin: pinFrom } : isPower(pinTo) ? { comp: toComp, pin: pinTo } : null;

        if (!groundSide || !powerSide || groundSide.comp === powerSide.comp) return null;

        const groundName = groundSide.comp.name || groundSide.comp.type;
        const powerName = powerSide.comp.name || powerSide.comp.type;
        return {
            message: `GND de ${groundName} (${groundSide.pin.name || groundSide.pin.id}) está conectado a un pin de ALIMENTACIÓN en ${powerName} (${powerSide.pin.name || powerSide.pin.id}) -- nunca es correcto, revisá ese cable`,
            componentIds: [groundSide.comp.id, powerSide.comp.id],
        };

    }

    //------------------------------------------------------
    // Obtener reporte legible
    //------------------------------------------------------

    getReport() {

        const result = this.validateCircuit();
        let text = "";

        if (result.errors.length > 0) {
            text += "❌ Errores:\n";
            result.errors.forEach(e => text += `  - ${e.message}\n`);
        }

        if (result.warnings.length > 0) {
            text += (result.errors.length > 0 ? "\n" : "") + "⚠️ Advertencias:\n";
            result.warnings.forEach(w => text += `  - ${w.message}\n`);
        }

        if (result.errors.length === 0 && result.warnings.length === 0) {
            text = "✅ Circuito válido";
        }

        return text;

    }

}