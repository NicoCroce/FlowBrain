const logger = { info: (text: string) => console.log(text) };

/** Every service goes through here. */
export const execute =
  <TInput, TOutput>(service: (input: TInput) => Promise<TOutput>) =>
  async (input: TInput) => {
    logger.info("input " + JSON.stringify(input));
    const output = await service(input);
    logger.info("output");
    return output;
  };
