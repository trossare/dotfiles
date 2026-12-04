import { Plugin } from "@opencode/plugin";
import * as v from "valibot";

const OptionsSchema = v.object({
  providerID: v.pipe(v.string(), v.trim(), v.minLength(1)),
  modelID: v.pipe(v.string(), v.trim(), v.minLength(1)),
  instructions: v.pipe(
    v.union([
      v.pipe(v.string(), v.trim(), v.minLength(1)),
      v.pipe(
        v.array(v.pipe(v.string(), v.trim(), v.minLength(1))),
        v.minLength(1),
      ),
    ]),
    v.transform((instructions) =>
      Array.isArray(instructions) ? instructions.join("\n") : instructions,
    ),
  ),
});

export default Plugin.define({
  id: "context-injector",
  async setup(ctx) {
    const result = v.safeParse(OptionsSchema, ctx.options);
    if (!result.success) {
      console.warn(
        "[model-search-prompt] Invalid plugin options; expected non-empty providerID, modelID, and instructions. No hook was registered.",
      );
      return;
    }

    const { providerID, modelID, instructions } = result.output;

    await ctx.session.hook(
      "context",
      (event) => {
        if (event.model.providerID !== providerID || event.model.id !== modelID)
          return;

        event.system.push({
          type: "text",
          text: instructions,
        });
      },
      { providerID },
    );
  },
});
