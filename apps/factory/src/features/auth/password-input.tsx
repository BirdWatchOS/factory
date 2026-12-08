// A password field with a show/hide toggle. Passwords stay masked until the person asks.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import type { InputProps } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useState } from "react";

export function PasswordInput({
  className,
  size = "default",
  ...props
}: Omit<InputProps, "type" | "className"> & { className?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <InputGroup className={className}>
      <InputGroupInput
        {...props}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        type={shown ? "text" : "password"}
        size={size}
      />
      <InputGroupAddon align="inline-end">
        <Button
          aria-controls={props.id}
          aria-label="Show password"
          aria-pressed={shown}
          onClick={() => setShown((value) => !value)}
          size="icon-xs"
          type="button"
          variant="ghost-muted"
        >
          {shown ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
        </Button>
      </InputGroupAddon>
    </InputGroup>
  );
}
