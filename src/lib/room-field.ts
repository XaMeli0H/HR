/**
 * Client-safe. Forms inside a room send the room they were shown for in this field; an
 * action refuses to run in another room. A host can have the application open in two
 * tabs and enter another room in one of them: a form still open in the other tab must
 * not write into the room entered last.
 */
export const ROOM_FIELD = '__room';
