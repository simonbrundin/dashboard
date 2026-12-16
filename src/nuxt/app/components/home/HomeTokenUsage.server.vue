<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3">
          <UIcon
            name="i-simple-icons-minimax"
            class="size-5 text-[#29c7d1]"
          />
          <div>
            <p class="text-xs text-muted">
              MinMax Tokens
            </p>
            <p class="text-lg font-semibold animate-pulse">
              --
            </p>
          </div>
        </div>

        <div class="text-right">
          <p class="text-xs text-muted">
            Kvar
          </p>
          <p class="font-medium">
            --
          </p>
        </div>
      </div>
    </template>

    <div class="py-2">
      <div class="h-2 bg-muted rounded-full animate-pulse" />
    </div>
  </UCard>
</template>
