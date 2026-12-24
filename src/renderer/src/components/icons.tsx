import type { IconDefinition } from '@fortawesome/fontawesome-common-types';
import {
  fa1, faArrowDown, faArrowLeft, faArrowRight, faArrowRightArrowLeft, faArrowRotateLeft, faArrowRotateRight,
  faArrowTurnDown, faArrowTurnUp, faArrowUp, faArrowUpFromBracket, faArrowUpRightFromSquare, faArrowsRotate,
  faBackwardStep, faBarsStaggered, faBookmark, faChartSimple, faCheck, faChevronDown, faChevronRight,
  faCircleCheck, faCircleExclamation, faCircleInfo, faCircleQuestion, faClockRotateLeft, faDice, faDownload,
  faEarthAmericas, faEllipsis, faEraser, faExpand, faForwardStep, faGear, faGlobe, faGripLines, faGripVertical,
  faHeadphones, faHeart as heartOn, faKey, faList, faLock, faMagnifyingGlass, faMinus, faMobileScreen, faMoon,
  faMountain, faPause, faPen, faPlane, faPlay, faPlugCircleXmark, faPlus, faQrcode, faRecordVinyl, faRepeat,
  faRightFromBracket, faRoute, faShareNodes, faShieldHalved, faShuffle, faSliders, faStop, faThumbsUp as thumbOn,
  faTowerBroadcast, faTriangleExclamation, faVolumeHigh, faVolumeLow, faVolumeXmark, faWandMagicSparkles, faXmark,
} from '@fortawesome/free-solid-svg-icons';
import {
  faCircle as faCircleLine, faCirclePlay as faCirclePlayLine, faClock as faClockLine, faCompass as faCompassLine,
  faCopy as faCopyLine, faEye as faEyeLine, faEyeSlash as faEyeSlashLine, faFileLines as faFileLinesLine,
  faFloppyDisk as faFloppyDiskLine, faHeart as heartOff, faImage as faImageLine, faMap as faMapLine,
  faMoon as faMoonLine, faNoteSticky as faNoteStickyLine, faSun as faSunLine, faThumbsUp as thumbOff,
  faTrashCan as faTrashCanLine,
} from '@fortawesome/free-regular-svg-icons';
import type { ReactElement, SVGProps } from 'react';

/**
 * Todos los iconos de la app, de Font Awesome Free. Se piden de aquí y por lo que significan, así cambiar una figura
 * no obliga a buscarla por las pantallas. Nadie dibuja iconos a mano.
 */
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string;
}
export type IconType = (props: IconProps) => ReactElement;

/** óptico: sus figuras miden 512 de alto; en un cuadro de 600 pesan lo mismo unas que otras y respiran junto al texto. */
const BOX = 600;

function Glyph({ icon, size = 24, children, ...rest }: IconProps & { icon: IconDefinition }) {
  const [width, height, , , path] = icon.icon;
  const named = rest['aria-label'] ? { role: 'img' } : { 'aria-hidden': true };
  return (
    <svg viewBox={`${(width - BOX) / 2} ${(height - BOX) / 2} ${BOX} ${BOX}`} width={size} height={size} fill="currentColor" {...named} {...rest}>
      {(Array.isArray(path) ? path : [path]).map((d) => <path key={d} d={d} />)}
      {children}
    </svg>
  );
}

const make = (icon: IconDefinition): IconType => function Icon(props) {
  return <Glyph icon={icon} {...props} />;
};

/** Vacío es que se puede; lleno, que ya está: lo decide la clase `fill-current` de quien lo usa. */
const twoStates = (off: IconDefinition, on: IconDefinition): IconType => function Icon(props) {
  return <Glyph icon={props.className?.includes('fill-current') ? on : off} {...props} />;
};

export const AlertTriangle = make(faTriangleExclamation);
export const ArrowDown = make(faArrowDown);
export const ArrowLeft = make(faArrowLeft);
export const ArrowLeftRight = make(faArrowRightArrowLeft);
export const ArrowRight = make(faArrowRight);
export const ArrowUp = make(faArrowUp);
export const ArrowUpDown = make(faArrowRightArrowLeft);
export const AudioLines = make(faChartSimple);
export const BadgeCheck = make(faCircleCheck);
export const BookMarked = make(faBookmark);
export const Check = make(faCheck);
export const ChevronDown = make(faChevronDown);
export const ChevronRight = make(faChevronRight);
export const CircleAlert = make(faCircleExclamation);
export const CircleCheck = make(faCircleCheck);
export const CircleHelp = make(faCircleQuestion);
export const Dices = make(faDice);
export const Disc3 = make(faRecordVinyl);
export const Download = make(faDownload);
export const Earth = make(faEarthAmericas);
export const Ellipsis = make(faEllipsis);
export const Equal = make(faGripLines);
export const Eraser = make(faEraser);
export const ExternalLink = make(faArrowUpRightFromSquare);
export const Globe = make(faGlobe);
export const GripVertical = make(faGripVertical);
export const Headphones = make(faHeadphones);
export const History = make(faClockRotateLeft);
export const Info = make(faCircleInfo);
export const KeyRound = make(faKey);
export const List = make(faList);
export const ListEnd = make(faArrowTurnDown);
export const ListMusic = make(faBarsStaggered);
export const ListPlus = make(faPlus);
export const ListStart = make(faArrowTurnUp);
export const ListX = make(faXmark);
export const Lock = make(faLock);
export const LogOut = make(faRightFromBracket);
export const Maximize2 = make(faExpand);
export const Minus = make(faMinus);
export const MoonStar = make(faMoon);
export const Mountain = make(faMountain);
export const OctagonAlert = make(faTriangleExclamation);
export const Pause = make(faPause);
export const Pencil = make(faPen);
export const Plane = make(faPlane);
export const Play = make(faPlay);
export const Plus = make(faPlus);
export const QrCode = make(faQrcode);
export const Radio = make(faTowerBroadcast);
export const RefreshCw = make(faArrowsRotate);
export const Repeat = make(faRepeat);
export const RotateCcw = make(faArrowRotateLeft);
export const RotateCw = make(faArrowRotateRight);
export const Route = make(faRoute);
export const Search = make(faMagnifyingGlass);
export const SearchCheck = make(faMagnifyingGlass);
export const Settings = make(faGear);
export const Share = make(faArrowUpFromBracket);
export const Share2 = make(faShareNodes);
export const ShieldAlert = make(faShieldHalved);
export const Shuffle = make(faShuffle);
export const SkipBack = make(faBackwardStep);
export const SkipForward = make(faForwardStep);
export const SlidersHorizontal = make(faSliders);
export const Smartphone = make(faMobileScreen);
export const Sparkles = make(faWandMagicSparkles);
export const Square = make(faStop);
export const Volume1 = make(faVolumeLow);
export const Volume2 = make(faVolumeHigh);
export const VolumeX = make(faVolumeXmark);
export const WifiOff = make(faPlugCircleXmark);
export const X = make(faXmark);

export const CircleDashed = make(faCircleLine);
export const Clock = make(faClockLine);
export const Compass = make(faCompassLine);
export const Copy = make(faCopyLine);
export const Eye = make(faEyeLine);
export const EyeOff = make(faEyeSlashLine);
export const FileText = make(faFileLinesLine);
export const Image = make(faImageLine);
export const FlatMap = make(faMapLine);
export const Moon = make(faMoonLine);
export const Save = make(faFloppyDiskLine);
export const SquarePlay = make(faCirclePlayLine);
export const StickyNote = make(faNoteStickyLine);
export const Sun = make(faSunLine);
export const Trash2 = make(faTrashCanLine);

export const Heart = twoStates(heartOff, heartOn);
export const ThumbsUp = twoStates(thumbOff, thumbOn);

/** Repetir una: el mismo signo con su «1», ya que el juego libre no lo trae. */
export const Repeat1: IconType = (props) => (
  <Glyph icon={faRepeat} {...props}><path d={fa1.icon[4] as string} transform="translate(195 160) scale(0.38)" /></Glyph>
);
