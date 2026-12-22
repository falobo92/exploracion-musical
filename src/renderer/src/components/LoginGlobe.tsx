import { Globe } from './globe/Globe';

const NONE = { left: 0, right: 0, top: 0, bottom: 0 };
const EMPTY = new Set<string>();
const HEAT = new Map<string, number>();
const nothing = () => undefined;

/** El globo de la app, de fondo en la pantalla de acceso: gira solo y no se toca. */
export default function LoginGlobe() {
  return (
    <Globe
      inset={NONE} focus={null} focusKey="acceso" intent="acceso" following={false} spin active
      heat={HEAT} lit={EMPTY} found={EMPTY} named={EMPTY} pins={[]} spots={[]}
      describe={() => ({ title: '' })} describeSpot={nothing} onPlace={nothing} onStyle={nothing} onSpot={nothing} onCity={nothing}
      className="absolute inset-0"
    />
  );
}
