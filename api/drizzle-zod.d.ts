// The public types of `hinojs/drizzle/zod`. Written by `pnpm api:update`: do not edit.

// export PageQueryOptions
interface PageQueryOptions {
    default?: number;
    max?: number;
}

// export pageNumberQuery
declare function pageNumberQuery(options?: PageQueryOptions): z.ZodObject<{
    page: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    limit: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
}, z.core.$strip>;

// export pageOf
declare function pageOf<Item extends z.ZodType>(item: Item): z.ZodObject<{
    items: z.ZodArray<Item>;
    nextCursor: z.ZodNullable<z.ZodString>;
    total: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;

// export pageQuery
declare function pageQuery(options?: PageQueryOptions): z.ZodObject<{
    limit: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    cursor: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;

// export pagesOf
declare function pagesOf<Item extends z.ZodType>(item: Item): z.ZodObject<{
    items: z.ZodArray<Item>;
    total: z.ZodNumber;
    page: z.ZodNumber;
    pages: z.ZodNumber;
}, z.core.$strip>;

// external z from 'zod'
