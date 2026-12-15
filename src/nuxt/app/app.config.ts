export default defineAppConfig({
  ui: {
    colors: {
      primary: 'ink',
      secondary: 'blue',
      success: 'green',
      info: 'blue',
      warning: 'yellow',
      error: 'red',
      neutral: 'gray'
    },
    button: {
      slots: {
        base: 'rounded-lg font-medium inline-flex items-center disabled:cursor-not-allowed aria-disabled:cursor-not-allowed disabled:opacity-75 aria-disabled:opacity-75 transition-colors'
      }
    },
    input: {
      slots: {
        base: 'w-full rounded-lg border-0 appearance-none placeholder:text-dimmed disabled:cursor-not-allowed disabled:opacity-75 transition-colors'
      }
    },
    card: {
      slots: {
        header: 'px-4 py-3 sm:px-4',
        body: 'p-4',
        footer: 'px-4 py-3 sm:px-4'
      }
    },
    dashboardNavbar: {
      slots: {
        root: 'h-(--ui-header-height) shrink-0 flex items-center justify-between border-b border-default px-4 sm:px-6 gap-1.5 bg-default',
        title: 'flex items-center gap-1.5 font-medium text-base text-highlighted truncate'
      }
    }
  }
})
