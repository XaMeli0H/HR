/** Form-level error banner; `message` is already translated. */
export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="fade-in bg-danger-soft text-danger rounded-md px-3 py-2 text-sm">
      {message}
    </p>
  );
}
