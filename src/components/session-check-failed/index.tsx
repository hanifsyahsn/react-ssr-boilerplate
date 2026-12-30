import { useState } from "react";
import { useDispatch } from "react-redux";
import { checkSessionThunk, type AppDispatch } from "../../store";
import { useLoading } from "../loading";

/** In place of a page that needs a sign-in, while nobody can say whether the visitor has one. */
export function SessionCheckFailed() {
    const dispatch = useDispatch<AppDispatch>();
    const loadingCtx = useLoading();
    const [tries, setTries] = useState(0);

    const handleRetry = async () => {
        loadingCtx?.setLoading(true);
        await dispatch(checkSessionThunk());
        loadingCtx?.setLoading(false);
        setTries((count) => count + 1);
    };

    return (
        <div className="mx-auto my-16 max-w-md px-4 text-center">
            <h1 className="mb-3 text-xl">We can't open this page right now</h1>
            {/* A new element after each try, or a screen reader says nothing when the next one fails too */}
            <p key={tries} role="alert" className="mb-6">
                We couldn't check whether you are signed in. Please try again in a moment.
            </p>
            <button type="button" onClick={handleRetry}>
                Try again
            </button>
        </div>
    );
}
